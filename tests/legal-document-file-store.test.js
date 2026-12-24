"use strict";

const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { createFileLegalDocumentStore } = require("../legal-document/legal-document-file-store.js");

test("file legal document store persists collections, files, content and chunks", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "legal-store-test-"));
  try {
    const store = createFileLegalDocumentStore({ rootDir, id: deterministicId() });
    const collection = await store.createCollection({ name: "合同审阅", owner: "tester" });
    const file = await store.createFile(collection.id, { name: "合同.txt", contentType: "text/plain", jurisdiction: "us" });
    const extractedPath = await store.saveExtractedText(file.id, "第八条\n不得转让合同权益");
    await store.updateFile(file.id, { indexingStatus: "indexed", extractedPath });
    await store.replaceChunks(file.id, [{
      text: "不得转让合同权益",
      quote: "不得转让合同权益",
      sectionPath: [{ level: "article", number: "第八条", title: "转让限制", raw: "第八条 转让限制" }],
      sectionTitle: "转让限制",
      sectionNumber: "第八条",
      locator: { lineStart: 2, lineEnd: 2 },
      embedding: [0.2, 0.8],
      embeddingDim: 2
    }]);
    const session = await store.createSession(collection.id, { title: "转让限制", owner: "tester" });
    await store.createMessage(session.id, { role: "user", content: "能否转让？" });
    await store.createMessage(session.id, { role: "assistant", answer: "不得转让。", citations: [] });

    const reloaded = createFileLegalDocumentStore({ rootDir, id: deterministicId() });
    const collections = await reloaded.listCollections({ actor: "tester" });
    assert.equal(collections.length, 1);
    assert.equal(collections[0].fileCount, 1);

    const content = await reloaded.readFileContent(file.id);
    assert.match(content.text, /不得转让合同权益/);
    const chunks = await reloaded.listChunks({ collectionId: collection.id });
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].jurisdiction, "us");
    assert.equal(chunks[0].locator.lineStart, 2);
    assert.equal(chunks[0].sectionNumber, "第八条");
    assert.equal(chunks[0].sectionPath[0].title, "转让限制");
    assert.deepEqual(chunks[0].embedding, [0.2, 0.8]);
    assert.equal(chunks[0].embeddingDim, 2);
    const sessions = await reloaded.listSessions(collection.id, { actor: "tester" });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].messageCount, 2);
    const sessionDetail = await reloaded.getSession(session.id, { actor: "tester" });
    assert.equal(sessionDetail.messages.length, 2);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test("file legal document store infers legacy US law files from strong filenames", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "legal-store-test-"));
  try {
    const storage = createMemoryStorage({
      [path.join(rootDir, "data", "legal-documents", "state.json")]: {
        collections: [{ id: "collection_1", name: "美国法律", owner: "tester" }],
        files: [{ id: "file_1", collectionId: "collection_1", name: "31 CFR Part 850.pdf", jurisdiction: "cn" }],
        chunks: [{ id: "chunk_1", collectionId: "collection_1", fileId: "file_1", text: "U.S. Investments", jurisdiction: "cn" }]
      }
    });
    const store = createFileLegalDocumentStore({ rootDir, storage });
    const files = await store.listFiles("collection_1", { actor: "tester" });
    const chunks = await store.listChunks({ collectionId: "collection_1" });

    assert.equal(files[0].jurisdiction, "us");
    assert.equal(chunks[0].jurisdiction, "us");
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test("file legal document store deletes files and indexed chunks", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "legal-store-test-"));
  const removedPaths = [];
  try {
    const storage = createMemoryStorage();
    storage.removePath = async (filePath) => removedPaths.push(filePath);
    const store = createFileLegalDocumentStore({ rootDir, storage, id: deterministicId() });
    const collection = await store.createCollection({ name: "删除测试", owner: "tester" });
    const file = await store.createFile(collection.id, { name: "rules.txt", contentType: "text/plain", jurisdiction: "us" });
    await store.replaceChunks(file.id, [{ text: "notifiable transaction", quote: "notifiable transaction" }]);

    const deleted = await store.deleteFile(file.id);
    const files = await store.listFiles(collection.id, { actor: "tester" });
    const chunks = await store.listChunks({ collectionId: collection.id });

    assert.equal(deleted.id, file.id);
    assert.equal(files.length, 0);
    assert.equal(chunks.length, 0);
    assert.equal(removedPaths[0], path.join(rootDir, "data", "legal-documents", "files", file.id));
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

function deterministicId() {
  let count = 0;
  return (prefix) => `${prefix}_${++count}`;
}

function createMemoryStorage(initialJson = {}) {
  const json = new Map(Object.entries(initialJson));
  return {
    readJson: async (filePath, fallback) => json.has(filePath) ? json.get(filePath) : fallback,
    writeJson: async (filePath, value) => json.set(filePath, value),
    ensureDir: async () => {},
    writeBuffer: async () => {},
    writeText: async () => {},
    readText: async (_filePath, fallback = "") => fallback
  };
}
