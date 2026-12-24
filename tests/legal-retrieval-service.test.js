"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLegalRetrievalService, expandAdjacentHits, retrieveChunks, tokenize } = require("../legal-document/legal-retrieval-service.js");

test("legal retrieval service ranks matching legal chunks and attaches files", () => {
  const service = createLegalRetrievalService();
  const files = [{ id: "file_1", name: "投资协议.txt", indexingStatus: "indexed" }];
  const chunks = [
    { id: "chunk_1", fileId: "file_1", text: "第八条 未经出租人书面同意，承租人不得转让合同权益。" },
    { id: "chunk_2", fileId: "file_1", text: "第九条 违约方应承担赔偿责任。" }
  ];

  const result = service.retrieve({ question: "未经同意能否转让合同权益？", chunks, files });

  assert.equal(result.hits.length, 1);
  assert.equal(result.hits[0].id, "chunk_1");
  assert.equal(result.hits[0].file.name, "投资协议.txt");
  assert.equal(result.trace.strategy, "keyword-overlap");
  assert.equal(result.trace.candidateChunkCount, 2);
});

test("retrieveChunks keeps legacy helper behavior", () => {
  const hits = retrieveChunks("违约责任", [
    { id: "chunk_1", fileId: "file_1", text: "违约方应承担赔偿责任。" }
  ], [{ id: "file_1", name: "合同.txt" }]);

  assert.equal(hits.length, 1);
  assert.equal(hits[0].file.name, "合同.txt");
});

test("legal retrieval tokenizer removes low signal Chinese question words", () => {
  const terms = tokenize("根据材料，是否可以转让合同权益？");
  assert.ok(terms.includes("材料"));
  assert.ok(terms.includes("转让合同权益"));
  assert.ok(terms.includes("转让"));
  assert.ok(terms.includes("合同"));
});

test("legal retrieval service prefers vector hits when embeddings are available", async () => {
  const service = createLegalRetrievalService({
    embeddingService: {
      embedTexts: async () => [[1, 0]]
    }
  });
  const files = [{ id: "file_1", name: "31 CFR.txt", indexingStatus: "indexed" }];
  const chunks = [
    { id: "chunk_1", fileId: "file_1", text: "unrelated text", embedding: [0, 1], embeddingDim: 2 },
    { id: "chunk_2", fileId: "file_1", text: "notifiable transaction notice", embedding: [1, 0], embeddingDim: 2 }
  ];

  const result = await service.retrieveHybrid({ question: "什么时候需要通知？", chunks, files });

  assert.equal(result.hits[0].id, "chunk_2");
  assert.equal(result.trace.strategy, "vector+keyword");
  assert.equal(result.trace.vectorSearchStatus, "searched");
  assert.equal(result.trace.vectorIndexedChunkCount, 2);
});

test("legal retrieval service fuses original and rewritten queries without domain-specific direction scores", async () => {
  const service = createLegalRetrievalService({
    embeddingService: {
      embedTexts: async (texts) => texts.map((text) => String(text).includes("outbound") ? [1, 0] : [0, 1])
    }
  });
  const files = [
    { id: "outbound", name: "outbound-material.pdf", indexingStatus: "indexed" },
    { id: "inbound", name: "inbound-material.pdf", indexingStatus: "indexed" }
  ];
  const chunks = [
    { id: "outbound_1", fileId: "outbound", text: "outbound investment by a U.S. person in an artificial intelligence company", embedding: [1, 0], embeddingDim: 2 },
    { id: "inbound_1", fileId: "inbound", text: "foreign investment in a United States business", embedding: [0, 1], embeddingDim: 2 }
  ];

  const result = await service.retrieveHybrid({
    question: "美国实体投资中国的大模型公司有啥问题？ outbound investment U.S. person AI company",
    originalQuestion: "美国实体投资中国的大模型公司有啥问题？",
    queries: ["美国实体投资中国的大模型公司有啥问题？", "outbound investment U.S. person AI company"],
    chunks,
    files,
    limit: 2
  });

  assert.equal(result.hits[0].id, "outbound_1");
  assert.equal(result.trace.retrievalQueryCount, 2);
  assert.equal(result.hits[0].directionScore, undefined);
});

test("legal hybrid retrieval limits chunks from the same file", async () => {
  const service = createLegalRetrievalService({
    embeddingService: {
      embedTexts: async () => [[1, 0]]
    }
  });
  const files = [
    { id: "file_big", name: "big.pdf", indexingStatus: "indexed" },
    { id: "file_small", name: "small.pdf", indexingStatus: "indexed" }
  ];
  const chunks = [
    ...Array.from({ length: 8 }, (_, index) => ({
      id: `big_${index}`,
      fileId: "file_big",
      text: "investment covered transaction",
      embedding: [1, 0],
      embeddingDim: 2
    })),
    { id: "small_1", fileId: "file_small", text: "investment covered transaction", embedding: [0.99, 0.01], embeddingDim: 2 }
  ];

  const result = await service.retrieveHybrid({ question: "investment transaction", chunks, files, limit: 5 });
  const bigCount = result.hits.filter((hit) => hit.fileId === "file_big").length;

  assert.equal(bigCount, 3);
  assert.ok(result.hits.some((hit) => hit.fileId === "file_small"));
});

test("legal retrieval service boosts explicit legal section references", () => {
  const service = createLegalRetrievalService();
  const files = [{ id: "file_1", name: "31 CFR.txt", indexingStatus: "indexed" }];
  const chunks = [
    { id: "chunk_1", fileId: "file_1", sectionNumber: "§ 850.226", sectionTitle: "Relevant agencies.", text: "Relevant agencies means the Department of the Treasury." },
    { id: "chunk_2", fileId: "file_1", sectionNumber: "§ 850.227", sectionTitle: "Subsidiary.", text: "Subsidiary means an entity." }
  ];

  const result = service.retrieve({ question: "§ 850.227 是什么意思？", chunks, files });

  assert.equal(result.hits[0].id, "chunk_2");
  assert.ok(result.hits[0].exactScore > 0);
});

test("legal retrieval service boosts definition intent chunks", () => {
  const service = createLegalRetrievalService();
  const files = [{ id: "file_1", name: "31 CFR.txt", indexingStatus: "indexed" }];
  const chunks = [
    { id: "chunk_1", fileId: "file_1", text: "A covered transaction may be notifiable." },
    { id: "chunk_2", fileId: "file_1", text: "AI system means a machine-based system that can make predictions or recommendations." }
  ];

  const result = service.retrieve({ question: "AI system 具体是怎么定义的？", chunks, files });

  assert.equal(result.hits[0].id, "chunk_2");
  assert.ok(result.hits[0].intentScore > 0);
});

test("legal retrieval expands adjacent chunks for answer context", () => {
  const files = [{ id: "file_1", name: "31 CFR.txt" }];
  const chunks = [
    { id: "chunk_0", fileId: "file_1", chunkIndex: 0, text: "Before context" },
    { id: "chunk_1", fileId: "file_1", chunkIndex: 1, text: "Matched context", score: 10 },
    { id: "chunk_2", fileId: "file_1", chunkIndex: 2, text: "After context" }
  ];

  const expanded = expandAdjacentHits({ hits: [chunks[1]], chunks, files, limit: 5, neighborWindow: 1 });

  assert.deepEqual(expanded.map((chunk) => chunk.id), ["chunk_1", "chunk_0", "chunk_2"]);
  assert.equal(expanded[1].file.name, "31 CFR.txt");
});

test("legal hybrid retrieval uses injected reranker for final ordering", async () => {
  const service = createLegalRetrievalService({
    rerankerService: {
      isEnabled: () => true,
      rerank: async ({ items, limit }) => items.slice().reverse().slice(0, limit)
    }
  });
  const files = [{ id: "file_1", name: "合同.txt", indexingStatus: "indexed" }];
  const chunks = [
    { id: "chunk_1", fileId: "file_1", text: "第一条 投资限制。投资人不得转让权益。" },
    { id: "chunk_2", fileId: "file_1", text: "第二条 投资限制。投资人应取得同意。" }
  ];

  const result = await service.retrieveHybrid({ question: "投资限制", chunks, files, limit: 1 });

  assert.equal(result.hits[0].id, "chunk_2");
  assert.equal(result.trace.rerankStatus, "external");
  assert.equal(result.trace.rerankCandidateCount, 2);
});
