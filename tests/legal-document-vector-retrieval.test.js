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

test("legal document routes index uploads with embeddings and retrieve through vector search", async () => {
  const { request } = createTestbed({
    embeddingService: {
      embedTexts: async (texts) => texts.map((text) => String(text || "").includes("notifiable transaction") ? [1, 0] : [0, 1])
    }
  });

  const created = await request("POST", "/api/legal/collections", { name: "US notice rules" });
  const collectionId = created.payload.collection.id;
  const file = await request("POST", `/api/legal/collections/${collectionId}/files`, {
    name: "31 CFR notice.txt",
    contentType: "text/plain",
    jurisdiction: "us",
    dataBase64: Buffer.from("Section 1\nA notifiable transaction requires notice to the Treasury.\nSection 2\nUnrelated filing rules.").toString("base64")
  });

  assert.equal(file.payload.ok, true);
  assert.equal(file.payload.vectorIndex.vectorIndexStatus, "indexed");
  assert.equal(file.payload.chunks[0].embeddingDim, 2);

  const qa = await request("POST", `/api/legal/collections/${collectionId}/qa`, {
    question: "什么时候需要通知？"
  });

  assert.equal(qa.payload.ok, true);
  assert.equal(qa.payload.retrievalTrace.strategy, "vector+keyword");
  assert.equal(qa.payload.retrievalTrace.vectorSearchStatus, "searched");
  assert.equal(qa.payload.retrievalTrace.vectorIndexedChunkCount, 2);
  assert.match(qa.payload.answer, /notifiable transaction/);
});

test("legal document service lazily vectorizes legacy chunks before retrieval", async () => {
  const store = createInMemoryLegalDocumentStore({ id: deterministicLegalId() });
  const collection = await store.createCollection({ name: "legacy legal docs", owner: "tester" });
  const file = await store.createFile(collection.id, { name: "legacy 31 CFR.txt", jurisdiction: "us", indexingStatus: "indexed", status: "indexed" });
  await store.replaceChunks(file.id, [{ id: "legacy_chunk_1", text: "A notifiable transaction requires notice to Treasury.", quote: "notifiable transaction", locator: { lineStart: 1, lineEnd: 1 } }]);
  const session = await store.createSession(collection.id, { title: "notice", owner: "tester" });
  const service = createLegalDocumentService({
    store,
    embeddingService: {
      embedTexts: async (texts) => texts.map((text) => /notifiable transaction|通知/.test(String(text || "")) ? [1, 0] : [0, 1])
    }
  });

  const result = await service.addSessionMessage(session.id, { question: "什么时候需要通知？" }, { currentUser: { username: "tester" } });
  const chunks = await store.listChunks({ collectionId: collection.id });

  assert.equal(result.ok, true);
  assert.equal(chunks[0].embeddingDim, 2);
  assert.equal(result.retrievalTrace.vectorMaintenanceStatus, "updated");
  assert.equal(result.retrievalTrace.strategy, "vector+keyword");
});

function deterministicLegalId() {
  let count = 0;
  return (prefix) => `${prefix}_${++count}`;
}
