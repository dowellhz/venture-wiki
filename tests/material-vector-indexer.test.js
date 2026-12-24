const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, rm, writeFile } = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createMaterialVectorIndexer, buildIndexDocuments, buildIndexDocumentsFromArchive } = require("../ingest/material/material-vector-indexer.js");

test("buildIndexDocuments includes uploaded, cleaned and public page markdown", () => {
  const docs = buildIndexDocuments({
    source: {
      id: "src1",
      title: "测试资料",
      type: "员工上传资料",
      sourcePriority: "upload-first",
      path: "browser-local://test.md"
    },
    material: {
      text: "上传正文包含公司业务、团队、融资和产品资料。".repeat(20),
      publicPages: [{ title: "官网", url: "https://example.com", rawText: "官网正文" }]
    },
    companyName: "测试公司",
    cleanedText: "清洗正文包含公司业务、团队、融资和产品资料，并已经去除网页导航噪音。".repeat(8),
    archivePath: "/tmp/archive",
    normalizeWikiText: (text) => String(text || "").trim()
  });

  assert.equal(docs.length, 3);
  assert.equal(docs[0].metadata.name, "uploaded.md");
  assert.equal(docs[1].metadata.name, "cleaned.md");
  assert.equal(docs[2].metadata.name, "public-pages/page-01.md");
  assert.match(docs[2].markdown, /官网正文/);
});

test("buildIndexDocumentsFromArchive rebuilds documents from archived files", async () => {
  const archivePath = await mkdtemp(path.join(os.tmpdir(), "material-vector-index-"));
  await mkdir(path.join(archivePath, "public-pages"), { recursive: true });
  await writeFile(path.join(archivePath, "manifest.json"), JSON.stringify({
    companyName: "归档公司",
    title: "归档资料",
    path: "browser-local://archive.md"
  }));
  await writeFile(path.join(archivePath, "uploaded.md"), "上传正文包含公司业务、团队、融资和产品资料。".repeat(20));
  await writeFile(path.join(archivePath, "cleaned.md"), "清洗正文包含公司业务、团队、融资和产品资料，并已经去除网页导航噪音。".repeat(8));
  await writeFile(path.join(archivePath, "public-pages/page-01.json"), JSON.stringify({
    title: "官网",
    url: "https://example.com",
    query: "归档公司 官网"
  }));
  await writeFile(path.join(archivePath, "public-pages/page-01.md"), "# 官网\n\n官网正文");

  const docs = await buildIndexDocumentsFromArchive({
    source: { id: "src_archive", title: "归档资料", type: "员工上传资料" },
    archivePath,
    normalizeWikiText: (text) => String(text || "").trim()
  });

  assert.equal(docs.length, 3);
  assert.equal(docs[0].metadata.name, "uploaded.md");
  assert.equal(docs[1].metadata.name, "cleaned.md");
  assert.equal(docs[2].uri, "https://example.com");
  assert.match(docs[2].markdown, /官网正文/);
});

test("material vector indexer skips both live and archived indexing when Postgres vectors are disabled", async () => {
  const indexer = createMaterialVectorIndexer({
    vectorStore: { isEnabled: () => false }, embeddingService: {}, intakeRules: {},
    normalizeWikiText: (text) => text, cleanPublicPageText: (text) => text
  });
  assert.deepEqual(await indexer.indexMaterial({}), { ok: false, skipped: true, reason: "postgres-disabled" });
  assert.deepEqual(await indexer.indexArchivedMaterial({}), { ok: false, skipped: true, reason: "postgres-disabled" });
});

test("material vector indexer stops on a failed document write without emitting completion", async () => {
  const upserts = [];
  const audits = [];
  let upsertCall = 0;
  const indexer = createMaterialVectorIndexer({
    vectorStore: {
      isEnabled: () => true,
      upsertDocument: async (input) => { upserts.push(input); upsertCall += 1; return { ok: upsertCall === 1 }; }
    },
    embeddingService: { embedTexts: async (texts) => texts.map((_text, index) => index === 0 ? Array(1024).fill(0.1) : undefined) },
    intakeRules: { rag: { chunkSize: 80, chunkOverlap: 10 } },
    normalizeWikiText: (text) => String(text || "").trim(),
    cleanPublicPageText: (text) => String(text || "").trim(),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });
  const result = await indexer.indexMaterial({
    source: { id: "s1", title: "Acme", type: "员工上传资料", path: "pasted:1" },
    material: {
      text: "Acme 提供企业软件产品和服务。".repeat(80),
      publicPages: [{ title: "官网", url: "https://example.test", rawText: "官网介绍企业软件产品。".repeat(40) }]
    },
    companyName: "Acme", cleanedText: "", archivePath: "/archive"
  });
  assert.equal(upserts.length, 2);
  assert.equal(result.ok, false);
  assert.equal(upserts[0].chunks[0].embeddingModel, "local-qwen3-embedding-0.6b-mlx");
  assert.equal(upserts.some(({ chunks }) => chunks.some((chunk) => chunk.embeddingDim === 0)), true);
  assert.equal(audits.length, 0);
});

test("material vector indexer ignores documents that produce no chunks", async () => {
  let embedded = 0;
  let cleaned = 0;
  const indexer = createMaterialVectorIndexer({
    vectorStore: {
      isEnabled: () => true,
      upsertDocument: async () => ({ ok: true }),
      deleteUnlistedDocumentsBySourceId: async () => {
        cleaned += 1;
        return { ok: true, deletedDocuments: 1 };
      }
    },
    embeddingService: { embedTexts: async () => { embedded += 1; return []; } },
    intakeRules: {}, normalizeWikiText: () => "", cleanPublicPageText: () => "",
    appendAuditEvent: async () => {}
  });
  const result = await indexer.indexMaterial({ source: { id: "s" }, material: { text: "" }, companyName: "Acme" });
  assert.equal(result.ok, true);
  assert.equal(result.documents, 0);
  assert.equal(result.chunks, 0);
  assert.equal(embedded, 0);
  assert.equal(cleaned, 0);
});

test("material vector indexer skips unchanged documents and embeddings", async () => {
  const states = new Map();
  let embeddingCalls = 0;
  const vectorStore = {
    isEnabled: () => true,
    readDocumentState: async (id) => states.get(id) || null,
    reconcileDocument: async ({ document, chunks }) => {
      states.set(document.id, {
        id: document.id,
        metadata: document.metadata,
        chunks: chunks.map((chunk) => ({
          id: chunk.id,
          metadata: chunk.metadata,
          embeddingDim: chunk.embeddingDim
        }))
      });
      return { ok: true };
    },
    deleteUnlistedDocumentsBySourceId: async () => ({ ok: true, deletedDocuments: 0 })
  };
  const indexer = createMaterialVectorIndexer({
    vectorStore,
    embeddingService: {
      resolveEmbeddingIdentity: () => ({ provider: "test", model: "embed-v1", dimensions: 3 }),
      embedTexts: async (texts) => {
        embeddingCalls += 1;
        return texts.map(() => [0.1, 0.2, 0.3]);
      }
    },
    intakeRules: { rag: { chunkSize: 200, chunkOverlap: 20 } },
    normalizeWikiText: (text) => text,
    cleanPublicPageText: (text) => text
  });
  const input = {
    source: { id: "source_incremental", title: "Acme", type: "upload" },
    material: { text: "Acme 提供企业软件和数据分析服务。".repeat(80) },
    companyName: "Acme",
    cleanedText: "",
    archivePath: "/archive"
  };

  const first = await indexer.indexMaterial(input);
  const second = await indexer.indexMaterial(input);

  assert.equal(first.reconciliation.documents.inserted, 1);
  assert.equal(first.documents, 1);
  assert.equal(first.totalDocuments, 1);
  assert.equal(second.documents, 0);
  assert.equal(second.chunks, 0);
  assert.equal(second.totalDocuments, 1);
  assert.equal(second.totalChunks > 0, true);
  assert.equal(second.reconciliation.documents.unchanged, 1);
  assert.equal(second.reconciliation.chunks.unchanged > 0, true);
  assert.equal(embeddingCalls, 1);
});

test("material vector indexer removes source documents no longer in the desired state", async () => {
  const retained = [];
  const indexer = createMaterialVectorIndexer({
    vectorStore: {
      isEnabled: () => true,
      readDocumentState: async () => null,
      reconcileDocument: async () => ({ ok: true }),
      deleteUnlistedDocumentsBySourceId: async (sourceId, documentIds) => {
        retained.push({ sourceId, documentIds });
        return { ok: true, deletedDocuments: 2 };
      }
    },
    embeddingService: { embedTexts: async (texts) => texts.map(() => [0.1, 0.2, 0.3]) },
    intakeRules: {},
    normalizeWikiText: (text) => text,
    cleanPublicPageText: (text) => text
  });

  const result = await indexer.indexMaterial({
    source: { id: "source_removed" },
    material: { text: "Acme company source material." },
    companyName: "Acme"
  });

  assert.equal(retained.length, 1);
  assert.equal(retained[0].sourceId, "source_removed");
  assert.equal(retained[0].documentIds.length, 1);
  assert.equal(result.reconciliation.documents.deleted, 2);
});

test("material vector indexer embeds only the changed chunk", async () => {
  let state = null;
  const batchSizes = [];
  const baseText = Array.from({ length: 12 }, (_item, index) => `第${index}段公司产品与经营资料。`.repeat(18)).join("\n\n");
  const vectorStore = {
    isEnabled: () => true,
    readDocumentState: async () => state,
    reconcileDocument: async ({ document, chunks }) => {
      state = {
        metadata: document.metadata,
        chunks: chunks.map((chunk) => ({
          id: chunk.id,
          metadata: chunk.metadata,
          embeddingDim: chunk.embeddingDim || 3
        }))
      };
      return { ok: true };
    },
    deleteUnlistedDocumentsBySourceId: async () => ({ ok: true, deletedDocuments: 0 })
  };
  const indexer = createMaterialVectorIndexer({
    vectorStore,
    embeddingService: {
      resolveEmbeddingIdentity: () => ({ provider: "test", model: "embed-v1", dimensions: 3 }),
      embedTexts: async (texts) => {
        batchSizes.push(texts.length);
        return texts.map(() => [0.1, 0.2, 0.3]);
      }
    },
    intakeRules: { rag: { chunkSize: 200, chunkOverlap: 20 } },
    normalizeWikiText: (text) => text,
    cleanPublicPageText: (text) => text
  });
  const input = (text) => ({
    source: { id: "source_one_chunk", title: "Acme", type: "upload" },
    material: { text },
    companyName: "Acme",
    cleanedText: "",
    archivePath: "/archive"
  });

  await indexer.indexMaterial(input(baseText));
  const changed = await indexer.indexMaterial(input(baseText.replace("第11段公司产品", "第11段更新产品")));

  assert.equal(batchSizes.length, 2);
  assert.equal(batchSizes[1], 1);
  assert.equal(changed.chunks, 1);
  assert.equal(changed.reconciliation.chunks.updated, 1);
  assert.equal(changed.reconciliation.chunks.unchanged > 0, true);
});

test("archived document builder tolerates missing and malformed archive files", async () => {
  const archivePath = await mkdtemp(path.join(os.tmpdir(), "material-vector-defensive-"));
  await mkdir(path.join(archivePath, "public-pages"));
  await writeFile(path.join(archivePath, "manifest.json"), "{invalid");
  await writeFile(path.join(archivePath, "cleaned.md"), "Acme 是一家企业软件公司，提供数据平台与分析产品。".repeat(20));
  await writeFile(path.join(archivePath, "public-pages", "ignored.json"), "{}");
  await writeFile(path.join(archivePath, "public-pages", "page-02.json"), JSON.stringify({
    title: "",
    url: "",
    extractionEngine: "readability",
    rawText: "Acme public profile"
  }));
  await writeFile(path.join(archivePath, "public-pages", "page-02.txt"), "# Text fallback\n\nAcme fallback page");
  await writeFile(path.join(archivePath, "public-pages", "page-03.json"), "invalid json");
  try {
    const docs = await buildIndexDocumentsFromArchive({
      source: { id: "src", companyName: "Acme", sourceType: "web", originalPath: "https://example.test/original" },
      companyName: "",
      archivePath
    });
    assert.equal(docs.some((doc) => doc.metadata.name === "cleaned.md"), true);
    assert.equal(docs.some((doc) => doc.markdown.includes("Text fallback")), true);
    assert.equal(docs.every((doc) => doc.id && doc.contentHash), true);
    assert.equal(docs.reconciliationSafe, false);
  } finally {
    await rm(archivePath, { recursive: true, force: true });
  }
});

test("archived indexing does not delete old documents when archive is incomplete", async () => {
  const archivePath = await mkdtemp(path.join(os.tmpdir(), "material-vector-incomplete-cleanup-"));
  await writeFile(path.join(archivePath, "manifest.json"), JSON.stringify({ companyName: "Acme", publicPageCount: 1 }));
  await writeFile(path.join(archivePath, "uploaded.md"), "Acme source".repeat(40));
  let cleanupCalls = 0;
  const indexer = createMaterialVectorIndexer({
    vectorStore: {
      isEnabled: () => true,
      readDocumentStatesBySourceId: async () => [{ id: "old", contentHash: "old", metadata: {} }],
      readDocumentState: async () => null,
      reconcileDocument: async () => ({ ok: true }),
      deleteUnlistedDocumentsBySourceId: async () => { cleanupCalls += 1; return { ok: true }; }
    },
    embeddingService: { embedTexts: async (texts) => texts.map(() => [0.1, 0.2]) },
    intakeRules: {}
  });
  try {
    const result = await indexer.indexArchivedMaterial({ source: { id: "src" }, archivePath, sourceVersion: "a".repeat(64) });
    assert.equal(result.ok, true);
    assert.equal(cleanupCalls, 0);
  } finally {
    await rm(archivePath, { recursive: true, force: true });
  }
});

test("material vector conflict prevents stale source cleanup", async () => {
  let cleanupCalls = 0;
  const indexer = createMaterialVectorIndexer({
    vectorStore: {
      isEnabled: () => true,
      readDocumentStatesBySourceId: async () => [{ id: "old", contentHash: "h", metadata: {} }],
      readDocumentState: async () => null,
      reconcileDocument: async () => ({ ok: false, conflict: true }),
      deleteUnlistedDocumentsBySourceId: async () => { cleanupCalls += 1; return { ok: true }; }
    },
    embeddingService: { embedTexts: async (texts) => texts.map(() => [0.1, 0.2]) },
    intakeRules: {},
    normalizeWikiText: (text) => text,
    cleanPublicPageText: (text) => text
  });

  const result = await indexer.indexMaterial({
    source: { id: "src" },
    material: { text: "Acme source material".repeat(40) },
    companyName: "Acme"
  });

  assert.equal(result.ok, false);
  assert.equal(result.retryable, true);
  assert.equal(result.reason, "vector-reconciliation-conflict");
  assert.equal(result.reconciliation.documents.conflicted, 1);
  assert.equal(cleanupCalls, 0);
});

test("archived document builder uses manifest and generated public-page markdown fallbacks", async () => {
  const archivePath = await mkdtemp(path.join(os.tmpdir(), "material-vector-manifest-"));
  await mkdir(path.join(archivePath, "public-pages"));
  await writeFile(path.join(archivePath, "manifest.json"), JSON.stringify({ title: "Manifest title", type: "upload", path: "manifest:path", originalPath: "manifest:original" }));
  await writeFile(path.join(archivePath, "uploaded.md"), "Uploaded source body".repeat(20));
  await writeFile(path.join(archivePath, "public-pages", "page-01.json"), JSON.stringify({
    title: "Official page",
    url: "https://example.test",
    extractionEngine: "crawler",
    searchSummary: "Search summary",
    query: "Acme official",
    intent: "official"
  }));
  try {
    const docs = await buildIndexDocumentsFromArchive({
      source: { id: "src" },
      companyName: "Acme",
      archivePath,
      normalizeWikiText: (text, options) => `${String(text || "").trim()}${options.keepParagraphs ? "" : "bad"}`,
      cleanPublicPageText: (text) => String(text || "").trim()
    });
    const page = docs.find((doc) => doc.kind === "public");
    assert.match(page.markdown, /Official page/);
    assert.match(page.markdown, /Search summary/);
    assert.equal(page.metadata.query, "Acme official");
    assert.equal(page.metadata.intent, "official");
  } finally {
    await rm(archivePath, { recursive: true, force: true });
  }
});

test("material vector indexer propagates archived document write failure with default chunk settings", async () => {
  const archivePath = await mkdtemp(path.join(os.tmpdir(), "material-vector-index-run-"));
  await writeFile(path.join(archivePath, "manifest.json"), JSON.stringify({ companyName: "Acme", title: "Acme source" }));
  await writeFile(path.join(archivePath, "uploaded.md"), "Acme provides enterprise software and analytics products. ".repeat(100));
  const upserts = [];
  const audits = [];
  const indexer = createMaterialVectorIndexer({
    vectorStore: { isEnabled: () => true, upsertDocument: async (payload) => { upserts.push(payload); return { ok: false }; } },
    embeddingService: { embedTexts: async (texts) => texts.map(() => [0.1, 0.2, 0.3]) },
    intakeRules: {},
    appendAuditEvent: async (...args) => audits.push(args)
  });
  try {
    const result = await indexer.indexArchivedMaterial({ source: { id: "src" }, archivePath, sourceVersion: "a".repeat(64) });
    assert.equal(result.ok, false);
    assert.equal(upserts.length, 1);
    assert.equal(upserts[0].sourceVersion, "a".repeat(64));
    assert.equal(upserts[0].chunks[0].embeddingModel, "local-hash");
    assert.equal(upserts[0].chunks[0].embeddingDim, 3);
    assert.equal(audits.length, 0);
  } finally {
    await rm(archivePath, { recursive: true, force: true });
  }
});
