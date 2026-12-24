"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLegalDocumentRoutes } = require("../legal-document/routes.js");
const { createLegalDocumentService } = require("../legal-document/legal-document-service.js");
const { createInMemoryLegalDocumentStore } = require("../legal-document/legal-document-store.js");
const { createMockResponse, parseJsonBody } = require("./helpers/http.js");
const { json } = require("../shared/http-utils.js");

function createTestbed(routeDeps = {}) {
  let body = {};
  const routes = createLegalDocumentRoutes({
    json,
    logApi: () => {},
    readBodyJson: async () => body,
    ...routeDeps
  });

  async function request(method, pathname, nextBody = {}, context = { currentUser: { username: "tester" } }) {
    body = nextBody;
    const res = createMockResponse();
    const handled = await routes.handle({ method }, res, new URL(pathname, "http://localhost"), context);
    return { handled, statusCode: res.statusCode, payload: parseJsonBody(res) };
  }

  async function rawRequest(method, pathname, nextBody = {}, context = { currentUser: { username: "tester" } }) {
    body = nextBody;
    const res = createMockResponse();
    const handled = await routes.handle({ method }, res, new URL(pathname, "http://localhost"), context);
    return { handled, res };
  }

  return { request, rawRequest };
}

test("legal document routes create collections, index uploaded files and answer with citations", async () => {
  const { request } = createTestbed();

  const created = await request("POST", "/api/legal/collections", { name: "某基金投资协议审阅" });
  assert.equal(created.handled, true);
  assert.equal(created.statusCode, 200);
  assert.equal(created.payload.ok, true);
  assert.equal(created.payload.collection.name, "某基金投资协议审阅");

  const collectionId = created.payload.collection.id;
  const file = await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "投资协议.pdf",
    contentType: "text/plain",
    jurisdiction: "cn",
    dataBase64: Buffer.from("第八条 转让限制\n未经出租人书面同意，承租人不得转让合同权益。\n第九条 违约责任\n违约方应承担赔偿责任。").toString("base64")
  });
  assert.equal(file.payload.ok, true);
  assert.equal(file.payload.file.collectionId, collectionId);
  assert.equal(file.payload.file.jurisdiction, "cn");
  assert.equal(file.payload.file.indexingStatus, "indexed");
  assert.ok(file.payload.chunks.length >= 1);
  assert.equal(file.payload.chunks[0].jurisdiction, "cn");

  const detail = await request("GET", `/api/legal/collections/${collectionId}`);
  assert.equal(detail.payload.ok, true);
  assert.equal(detail.payload.files.length, 1);

  const content = await request("GET", `/api/legal/files/${file.payload.file.id}/content`);
  assert.equal(content.payload.ok, true);
  assert.match(content.payload.text, /承租人不得转让合同权益/);

  const display = await request("GET", `/api/legal/files/${file.payload.file.id}/display`);
  assert.equal(display.payload.ok, true);
  assert.equal(display.payload.display.type, "text");
  assert.match(display.payload.display.text, /承租人不得转让合同权益/);

  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "未经同意能否转让合同权益？"
  });
  assert.equal(qa.payload.ok, true);
  assert.match(qa.payload.answer, /承租人不得转让合同权益/);
  assert.ok(qa.payload.citations.length >= 1);
  assert.equal(qa.payload.retrievalTrace.status, "grounded");
  assert.equal(qa.payload.retrievalTrace.strategy, "keyword-overlap");
  assert.equal(qa.payload.retrievalTrace.indexedFileCount, 1);
  assert.equal(qa.payload.retrievalTrace.pendingFileCount, 0);
  assert.equal(qa.payload.retrievalTrace.failedFileCount, 0);

  const sessions = await request("GET", `/api/legal/collections/${collectionId}/sessions`);
  assert.equal(sessions.payload.ok, true);
  assert.equal(sessions.payload.sessions.length, 1);
  assert.equal(sessions.payload.sessions[0].id, qa.payload.session.id);
  assert.equal(sessions.payload.sessions[0].messageCount, 2);

  const sessionDetail = await request("GET", `/api/legal/qa/sessions/${qa.payload.session.id}`);
  assert.equal(sessionDetail.payload.ok, true);
  assert.equal(sessionDetail.payload.session.messages.length, 2);
  assert.equal(sessionDetail.payload.session.messages[0].role, "user");

  const locator = await request("GET", `/api/legal/citations/${qa.payload.message.id}/0/locator`);
  assert.equal(locator.payload.ok, true);
  assert.equal(locator.payload.locator.fileId, file.payload.file.id);
  assert.equal(locator.payload.locator.locator.type, "line-range");

  const followUp = await request("POST", `/api/legal/qa/sessions/${qa.payload.session.id}/messages`, {
    content: "违约方承担什么责任？"
  });
  assert.equal(followUp.payload.ok, true);
  assert.match(followUp.payload.answer, /赔偿责任/);

  const cleared = await request("DELETE", `/api/legal/qa/sessions/${qa.payload.session.id}/messages`);
  assert.equal(cleared.payload.ok, true);
  assert.equal(cleared.payload.session.messages.length, 0);
  const clearedSession = await request("GET", `/api/legal/qa/sessions/${qa.payload.session.id}`);
  assert.equal(clearedSession.payload.session.messages.length, 0);
});

test("legal document service defaults US legal collection before China legal collection", async () => {
  const service = createLegalDocumentService({
    store: {
      listCollections: async () => [
        { id: "collection_cn", name: "中国法律资料库", updatedAt: "2026-07-10T12:00:00.000Z", fileCount: 2 },
        { id: "collection_us", name: "美国法律资料库", updatedAt: "2026-07-01T12:00:00.000Z", fileCount: 1 }
      ]
    }
  });

  const result = await service.listCollections({ currentUser: { username: "tester" } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.collections.map((item) => item.id), ["collection_us", "collection_cn"]);
});

test("legal document routes export a qa answer message as pdf", async () => {
  const { rawRequest } = createTestbed({
    legalDocumentService: {
      exportMessagePdf: async (messageId) => ({
        ok: true,
        buffer: Buffer.from("%PDF legal qa"),
        filename: `${messageId}.pdf`,
        contentType: "application/pdf"
      })
    }
  });

  const result = await rawRequest("GET", "/api/legal/qa/messages/legal_msg_answer_1/pdf");

  assert.equal(result.handled, true);
  assert.equal(result.res.statusCode, 200);
  assert.equal(result.res.headers["content-type"], "application/pdf");
  assert.match(result.res.headers["content-disposition"], /filename\*=UTF-8''legal_msg_answer_1\.pdf/);
  assert.match(result.res.body, /%PDF legal qa/);
});

test("legal document routes reject unknown collections with 404", async () => {
  const { request } = createTestbed();
  const result = await request("GET", "/api/legal/collections/missing");
  assert.equal(result.handled, true);
  assert.equal(result.statusCode, 404);
  assert.equal(result.payload.ok, false);
});

test("legal document routes allow common knowledge mode without uploaded evidence", async () => {
  const { request } = createTestbed({
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ question, contexts, instructions }) => {
        assert.equal(question, "DeepSeek 是否大于 10 的 25 次方？");
        assert.deepEqual(contexts, []);
        assert.match(instructions, /增加常识/);
        return {
          answer: "不是，10 的 25 次方远大于常见 AI 模型参数数量级。",
          citations: []
        };
      }
    }
  });
  const created = await request("POST", "/api/legal/collections", { name: "常识问答" });
  const qa = await request("POST", `/api/legal/collections/${created.payload.collection.id}/qa`, {
    question: "DeepSeek 是否大于 10 的 25 次方？",
    answerMode: "common"
  });

  assert.equal(qa.payload.ok, true);
  assert.equal(qa.payload.answerMode, "common");
  assert.equal(qa.payload.engine, "legal-model");
  assert.equal(qa.payload.citations.length, 0);
  assert.equal(qa.payload.retrievalTrace.status, "common_knowledge");
  assert.match(qa.payload.answer, /10 的 25 次方/);
});

test("legal document routes retrieve local files before common knowledge answer", async () => {
  const { request } = createTestbed({
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ question, contexts, instructions }) => {
        assert.equal(question, "合同权益能不能转让？也说下一般风险。");
        assert.equal(contexts.length, 1);
        assert.match(contexts[0].text, /承租人不得转让合同权益/);
        assert.match(instructions, /优先参考 contexts 中的本地上传材料/);
        return {
          answer: "根据上传材料，未经出租人书面同意不得转让合同权益。[L1]\n\n一般风险还包括违约责任和同意程序。",
          citations: [{ id: "L1", chunkId: contexts[0].id, fileId: contexts[0].fileId, quote: "承租人不得转让合同权益" }]
        };
      }
    }
  });

  const created = await request("POST", "/api/legal/collections", { name: "常识加本地材料" });
  const collectionId = created.payload.collection.id;
  await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "lease.txt",
    contentType: "text/plain",
    jurisdiction: "cn",
    dataBase64: Buffer.from("第八条 转让限制\n未经出租人书面同意，承租人不得转让合同权益。").toString("base64")
  });
  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "合同权益能不能转让？也说下一般风险。",
    answerMode: "common"
  });

  assert.equal(qa.payload.ok, true);
  assert.equal(qa.payload.answerMode, "common");
  assert.equal(qa.payload.engine, "legal-model");
  assert.equal(qa.payload.citations.length, 1);
  assert.equal(qa.payload.retrievalTrace.status, "common_knowledge_with_files");
  assert.equal(qa.payload.retrievalTrace.originalHitCount, 1);
  assert.equal(qa.payload.retrievalTrace.contextCount, 1);
  assert.match(qa.payload.answer, /\[L1\]/);
  assert.match(qa.payload.answer, /一般风险/);
});

test("legal document routes reject web answer mode until searchable citations are reliable", async () => {
  const { request } = createTestbed();
  const created = await request("POST", "/api/legal/collections", { name: "联网暂未开放" });
  const qa = await request("POST", `/api/legal/collections/${created.payload.collection.id}/qa`, {
    question: "美元基金投资宇树科技会有啥具体的问题",
    answerMode: "web"
  });

  assert.equal(qa.handled, true);
  assert.equal(qa.statusCode, 400);
  assert.equal(qa.payload.ok, false);
  assert.match(qa.payload.error, /暂未开放/);
});

test("legal document routes delete uploaded files and their indexed chunks", async () => {
  const { request } = createTestbed();
  const created = await request("POST", "/api/legal/collections", { name: "删除测试" });
  const collectionId = created.payload.collection.id;
  const uploaded = await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "rules.txt",
    contentType: "text/plain",
    jurisdiction: "us",
    dataBase64: Buffer.from("Section 1\nA notifiable transaction requires notice to Treasury.").toString("base64")
  });
  const fileId = uploaded.payload.file.id;

  const deleted = await request("DELETE", `/api/legal/files/${fileId}`);
  assert.equal(deleted.handled, true);
  assert.equal(deleted.payload.ok, true);
  assert.equal(deleted.payload.file.id, fileId);

  const detail = await request("GET", `/api/legal/collections/${collectionId}`);
  assert.equal(detail.payload.ok, true);
  assert.equal(detail.payload.files.length, 0);

  const missing = await request("GET", `/api/legal/files/${fileId}/content`);
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.payload.ok, false);

  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "什么时候需要通知？"
  });
  assert.equal(qa.payload.ok, true);
  assert.equal(qa.payload.retrievalTrace.status, "no_evidence");
});

test("legal document routes can reindex an existing file", async () => {
  const { request } = createTestbed({
    legalDocumentService: {
      reindexFile: async (fileId) => ({
        ok: true,
        file: { id: fileId, indexingStatus: "indexed" },
        chunks: [{ id: "chunk_1" }]
      })
    }
  });

  const result = await request("POST", "/api/legal/files/file_1/reindex");
  assert.equal(result.handled, true);
  assert.equal(result.payload.ok, true);
  assert.equal(result.payload.file.id, "file_1");
  assert.equal(result.payload.file.indexingStatus, "indexed");
});

test("legal document routes serve original files inline", async () => {
  const routes = createLegalDocumentRoutes({
    json,
    logApi: () => {},
    readBodyJson: async () => ({}),
    legalDocumentService: {
      getOriginalFile: async (fileId) => ({
        ok: true,
        file: { id: fileId },
        filename: "rules.pdf",
        contentType: "application/pdf",
        buffer: Buffer.from("pdf bytes")
      })
    }
  });
  const res = createMockResponse();

  const handled = await routes.handle(
    { method: "GET" },
    res,
    new URL("/api/legal/files/file_1/original", "http://localhost"),
    { currentUser: { username: "tester" } }
  );

  assert.equal(handled, true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "application/pdf");
  assert.match(res.headers["content-disposition"], /inline/);
  assert.equal(res.body, "pdf bytes");
});

test("legal document service returns pdf display metadata when original is available", async () => {
  const store = createInMemoryLegalDocumentStore();
  const collection = await store.createCollection({ name: "PDF preview", owner: "tester" });
  const file = await store.createFile(collection.id, {
    name: "rules.pdf",
    filename: "rules.pdf",
    contentType: "application/pdf",
    originalPath: "/virtual/rules.pdf",
    originalBuffer: Buffer.from("pdf bytes"),
    extractedText: "PDF text"
  });
  const service = createLegalDocumentService({ store });

  const result = await service.getFileDisplay(file.id, { currentUser: { username: "tester" } });

  assert.equal(result.ok, true);
  assert.equal(result.display.type, "pdf");
  assert.match(result.display.originalUrl, /\/api\/legal\/files\/.+\/original/);
});

test("legal document service reindexes from permanently saved original file", async () => {
  const store = createInMemoryLegalDocumentStore();
  const collection = await store.createCollection({ name: "Retry library", owner: "tester" });
  let file = await store.createFile(collection.id, {
    name: "rules.pdf",
    filename: "rules.pdf",
    contentType: "application/pdf",
    jurisdiction: "us",
    originalPath: "/tmp/rules.pdf",
    status: "failed",
    indexingStatus: "failed",
    error: "old failure"
  });
  let receivedPayload = null;
  const service = createLegalDocumentService({
    store,
    documentExtractionService: {
      extractFile: async (payload) => {
        receivedPayload = payload;
        return {
          ok: true,
          engine: "test-extractor",
          text: "Section 1\nA U.S. person must file a notice for a notifiable transaction."
        };
      }
    }
  });

  const result = await service.reindexFile(file.id, { currentUser: { username: "tester" } });
  file = result.file;

  assert.equal(result.ok, true);
  assert.equal(file.indexingStatus, "indexed");
  assert.equal(file.error, "");
  assert.equal(receivedPayload.stagedPath, "/tmp/rules.pdf");
  assert.equal(receivedPayload.dataBase64, "");
  assert.equal(result.chunks.length, 1);
});

test("legal document service does not rebuild an already completed index revision", async () => {
  const store = createInMemoryLegalDocumentStore();
  const collection = await store.createCollection({ name: "Stable index", owner: "tester" });
  const file = await store.createFile(collection.id, {
    name: "rules.txt",
    filename: "rules.txt",
    contentType: "text/plain",
    originalPath: "/tmp/rules.txt",
    status: "indexed",
    indexingStatus: "indexed",
    indexRevision: "embedding:v1"
  });
  let extractionCalls = 0;
  const service = createLegalDocumentService({
    store,
    documentExtractionService: {
      extractFile: async () => { extractionCalls += 1; return { ok: true, text: "unused" }; }
    }
  });

  const result = await service.reindexFile(file.id, { currentUser: { username: "tester" } });

  assert.equal(result.ok, true);
  assert.equal(result.pipeline.skipped, true);
  assert.equal(extractionCalls, 0);
});

test("legal document routes can use injected model answerer", async () => {
  const { request } = createTestbed({
    legalModelAnswerer: {
      isAvailable: () => true,
      answer: async ({ contexts }) => ({
        answer: "模型根据材料回答：未经出租人书面同意不得转让。[L1]",
        citations: [{ chunkId: contexts[0].id, fileId: contexts[0].fileId, quote: "承租人不得转让合同权益" }]
      })
    }
  });

  const created = await request("POST", "/api/legal/collections", { name: "模型问答" });
  const collectionId = created.payload.collection.id;
  await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "合同.txt",
    contentType: "text/plain",
    dataBase64: Buffer.from("第八条 转让限制\n未经出租人书面同意，承租人不得转让合同权益。").toString("base64")
  });
  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "能否转让合同权益？"
  });

  assert.equal(qa.payload.ok, true);
  assert.equal(qa.payload.engine, "legal-model");
  assert.match(qa.payload.answer, /模型根据材料回答/);
  assert.equal(qa.payload.citations.length, 1);
});
