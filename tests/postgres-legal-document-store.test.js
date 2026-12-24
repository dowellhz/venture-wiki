"use strict";

const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { createPostgresLegalDocumentStore } = require("../storage/postgres/legal-document/postgres-legal-document-store.js");
const { importLegacyLegalDocumentState } = require("../storage/postgres/legal-document/postgres-legal-document-migration.js");
const { mapMessage } = require("../storage/postgres/legal-document/postgres-legal-document-mappers.js");

test("postgres legal document store persists chunk metadata and messages", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "legal-pg-store-test-"));
  const db = createFakeLegalDb();
  try {
    const store = createPostgresLegalDocumentStore({
      rootDir,
      query: db.query,
      withClient: async (callback) => callback({ query: db.query }),
      ensureSchema: async () => true,
      now: fixedNow(),
      id: deterministicId()
    });

    const collection = await store.createCollection({ name: "美国法律", owner: "tester" });
    const file = await store.createFile(collection.id, {
      name: "31 CFR Part 850.pdf",
      filename: "31 CFR Part 850.pdf",
      jurisdiction: "us",
      contentType: "application/pdf"
    });
    const saved = await store.saveOriginalFile(file.id, {
      filename: file.filename,
      dataBase64: Buffer.from("pdf bytes").toString("base64")
    });
    await store.saveExtractedText(file.id, "§ 850.226 Covered transaction.\nA covered transaction may be notifiable.");
    await store.updateFile(file.id, { originalPath: saved.originalPath, extractedPath: path.join(rootDir, "data/legal-documents/files", file.id, "extracted.md"), indexingStatus: "indexed", status: "indexed" });
    await store.replaceChunks(file.id, [{
      id: "chunk_1",
      text: "A covered transaction may be notifiable.",
      quote: "covered transaction may be notifiable",
      sectionPath: [{ level: "section", number: "§ 850.226", title: "Covered transaction.", raw: "§ 850.226 Covered transaction." }],
      sectionNumber: "§ 850.226",
      sectionTitle: "Covered transaction.",
      locator: { lineStart: 1, lineEnd: 2 },
      embedding: [0.2, 0.8],
      embeddingDim: 2
    }], { indexRevision: "embedding:v1" });

    const chunks = await store.listChunks({ collectionId: collection.id });
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].sectionNumber, "§ 850.226");
    assert.equal(chunks[0].sectionPath[0].title, "Covered transaction.");
    assert.deepEqual(chunks[0].embedding, [0.2, 0.8]);
    assert.equal((await store.readFileContent(file.id)).file.indexRevision, "embedding:v1");

    const session = await store.createSession(collection.id, { title: "notice", owner: "tester" });
    await store.createMessage(session.id, { role: "user", content: "什么时候通知？" });
    const answer = await store.createMessage(session.id, {
      role: "assistant",
      answer: "需要判断是否为 notifiable transaction。[L1]",
      citations: [{ id: "L1", chunkId: "chunk_1", fileId: file.id }]
    });

    const sessionDetail = await store.getSession(session.id, { actor: "tester" });
    assert.equal(sessionDetail.messages.length, 2);
    assert.equal(sessionDetail.messages[1].id, answer.id);
    assert.equal(sessionDetail.messages[1].citations[0].chunkId, "chunk_1");
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test("postgres legal document migration imports legacy file state", async () => {
  const db = createFakeLegalDb();
  const result = await importLegacyLegalDocumentState({
    query: db.query,
    storage: {
      readJson: async () => ({
        collections: [{ id: "collection_1", name: "旧资料库", owner: "tester" }],
        files: [{ id: "file_1", collectionId: "collection_1", name: "31 CFR.txt", jurisdiction: "us", indexingStatus: "indexed" }],
        chunks: [{ id: "chunk_1", collectionId: "collection_1", fileId: "file_1", jurisdiction: "us", text: "notifiable transaction", embedding: [1, 0], embeddingDim: 2 }],
        sessions: [{ id: "session_1", collectionId: "collection_1", title: "旧问答", owner: "tester" }],
        messages: [{ id: "message_1", sessionId: "session_1", role: "assistant", answer: "旧回答" }]
      })
    },
    statePath: "/tmp/state.json",
    now: fixedNow()
  });

  const chunks = await db.query("SELECT * FROM legal_chunks WHERE ($1 = '' OR collection_id = $1) AND ($2 = '' OR file_id = $2)", ["collection_1", ""]);
  assert.equal(result.imported, true);
  assert.equal(result.files, 1);
  assert.equal(chunks.rows[0].id, "chunk_1");
  assert.deepEqual(chunks.rows[0].embedding_json, [1, 0]);
});

test("postgres legal document mapper treats empty retrieval trace as absent", () => {
  const message = mapMessage({
    id: "message_1",
    session_id: "session_1",
    role: "user",
    content: "问题",
    retrieval_trace: {},
    created_at: "2026-07-10T00:00:00.000Z"
  });

  assert.equal(message.retrievalTrace, null);
});

test("postgres legal document store persists collection visibility and separates read from manage", async () => {
  const db = createFakeLegalDb();
  const store = createPostgresLegalDocumentStore({
    query: db.query,
    withClient: async (callback) => callback({ query: db.query }),
    ensureSchema: async () => true,
    storage: { readJson: async (_filePath, fallback) => fallback },
    now: fixedNow(),
    id: deterministicId()
  });

  const collection = await store.createCollection({ name: "团队资料", owner: "alice" });
  assert.equal(collection.visibility, "private");
  assert.equal((await store.listCollections()).length, 0);
  assert.equal(await store.getCollection(collection.id), null);
  assert.equal((await store.listCollections({ actor: "bob" })).length, 0);

  const shared = await store.updateCollection(collection.id, { visibility: "shared" });
  assert.equal(shared.visibility, "shared");
  assert.equal((await store.listCollections({ actor: "bob" })).length, 1);
  assert.equal(await store.getManageableCollection(collection.id, { actor: "bob" }), null);
  assert.equal((await store.getManageableCollection(collection.id, { actor: "alice" })).id, collection.id);
});

test("postgres legal document store deletes files and indexed chunks", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "legal-pg-store-test-"));
  const db = createFakeLegalDb();
  const removedPaths = [];
  try {
    const store = createPostgresLegalDocumentStore({
      rootDir,
      query: db.query,
      withClient: async (callback) => callback({ query: db.query }),
      ensureSchema: async () => true,
      storage: {
        removePath: async (filePath) => removedPaths.push(filePath),
        readJson: async (_filePath, fallback) => fallback
      },
      now: fixedNow(),
      id: deterministicId()
    });
    const collection = await store.createCollection({ name: "删除测试", owner: "tester" });
    const file = await store.createFile(collection.id, { name: "rules.txt", jurisdiction: "us" });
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

function createFakeLegalDb() {
  const data = {
    collections: [],
    files: [],
    chunks: [],
    sessions: [],
    messages: []
  };
  async function query(sql = "", params = []) {
    const text = String(sql || "");
    if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(text.trim())) return { rows: [], rowCount: 0 };
    if (/INSERT INTO legal_collections/.test(text)) {
      data.collections.push({ id: params[0], name: params[1], description: params[2], owner: params[3], visibility: params[4], created_at: params[5], updated_at: params[6] });
      return { rows: [], rowCount: 1 };
    }
    if (/SELECT c\.\*, COUNT\(f\.id\).*FROM legal_collections c/s.test(text)) {
      const filtersById = /WHERE c\.id = \$1/.test(text);
      const manageOnly = /c\.owner = \$2 OR/.test(text) && !/c\.visibility = 'shared'/.test(text);
      const id = filtersById ? params[0] : "";
      const actor = params[filtersById ? 1 : 0] || "";
      const rows = data.collections
        .filter((item) => !id || item.id === id)
        .filter((item) => !item.owner || item.owner === actor || (!manageOnly && item.visibility === "shared") || actor === "admin" || actor === "system-worker")
        .map((item) => ({ ...item, file_count: data.files.filter((file) => file.collection_id === item.id).length }));
      return { rows, rowCount: rows.length };
    }
    if (/UPDATE legal_collections\s+SET visibility/s.test(text)) {
      const collection = data.collections.find((item) => item.id === params[0]);
      if (collection) Object.assign(collection, { visibility: params[1], updated_at: params[2] });
      return { rows: collection ? [{ ...collection }] : [], rowCount: collection ? 1 : 0 };
    }
    if (/SELECT count\(\*\)::int AS file_count FROM legal_files/.test(text)) {
      return { rows: [{ file_count: data.files.filter((file) => file.collection_id === params[0]).length }], rowCount: 1 };
    }
    if (/INSERT INTO legal_files/.test(text)) {
      data.files.push({
        id: params[0], collection_id: params[1], name: params[2], filename: params[3], content_type: params[4],
        jurisdiction: params[5], size_bytes: params[6], status: params[7], indexing_status: params[8],
        locator_mode: params[9], original_path: params[10], extracted_path: params[11], error: params[12],
        created_at: params[13], updated_at: params[14]
      });
      return { rows: [], rowCount: 1 };
    }
    if (/UPDATE legal_files SET index_revision/.test(text)) {
      const file = data.files.find((item) => item.id === params[0]);
      if (file) Object.assign(file, { index_revision: params[1], updated_at: params[2] });
      return { rows: [], rowCount: file ? 1 : 0 };
    }
    if (/UPDATE legal_files SET/.test(text)) {
      const file = data.files.find((item) => item.id === params[0]);
      if (file) Object.assign(file, {
        name: params[1], filename: params[2], content_type: params[3], jurisdiction: params[4], size_bytes: params[5],
        status: params[6], indexing_status: params[7], locator_mode: params[8], original_path: params[9],
        extracted_path: params[10], index_revision: params[11], error: params[12], updated_at: params[13]
      });
      return { rows: [], rowCount: file ? 1 : 0 };
    }
    if (/SELECT \* FROM legal_files WHERE id = \$1/.test(text)) {
      const rows = data.files.filter((item) => item.id === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (/DELETE FROM legal_files WHERE id/.test(text)) {
      const before = data.files.length;
      data.files = data.files.filter((item) => item.id !== params[0]);
      data.chunks = data.chunks.filter((item) => item.file_id !== params[0]);
      return { rows: [], rowCount: before - data.files.length };
    }
    if (/UPDATE legal_collections SET updated_at/.test(text)) {
      const collection = data.collections.find((item) => item.id === params[0]);
      if (collection) collection.updated_at = params[1];
      return { rows: [], rowCount: collection ? 1 : 0 };
    }
    if (/DELETE FROM legal_chunks WHERE file_id/.test(text)) {
      data.chunks = data.chunks.filter((item) => item.file_id !== params[0]);
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO legal_chunks/.test(text)) {
      data.chunks.push({
        id: params[0], collection_id: params[1], file_id: params[2], jurisdiction: params[3], chunk_index: params[4],
        section_path: JSON.parse(params[5]), section_title: params[6], section_number: params[7], heading: params[8],
        page_number: params[9], text: params[10], quote: params[11], locator: JSON.parse(params[12]),
        embedding_dim: params[13], embedding_json: JSON.parse(params[15]), created_at: params[16]
      });
      return { rows: [], rowCount: 1 };
    }
    if (/SELECT \*\s+FROM legal_chunks/s.test(text)) {
      const [collectionId, fileId] = params;
      const rows = data.chunks.filter((item) => (!collectionId || item.collection_id === collectionId) && (!fileId || item.file_id === fileId));
      return { rows, rowCount: rows.length };
    }
    if (/INSERT INTO legal_qa_sessions/.test(text)) {
      data.sessions.push({ id: params[0], collection_id: params[1], title: params[2], owner: params[3], created_at: params[4], updated_at: params[5] });
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO legal_qa_messages/.test(text)) {
      data.messages.push({ id: params[0], session_id: params[1], role: params[2], content: params[3], answer: params[4], citations: JSON.parse(params[5]), retrieval_trace: JSON.parse(params[6]), created_at: params[7] });
      return { rows: [], rowCount: 1 };
    }
    if (/SELECT \* FROM legal_qa_sessions WHERE id/.test(text)) {
      const rows = data.sessions.filter((item) => item.id === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (/SELECT s\.\*\s+FROM legal_qa_sessions/s.test(text)) {
      const rows = data.sessions.filter((item) => item.id === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (/SELECT \* FROM legal_qa_messages/.test(text)) {
      const rows = data.messages.filter((item) => item.session_id === params[0]);
      return { rows, rowCount: rows.length };
    }
    return { rows: [], rowCount: 0 };
  }
  return { query };
}

function deterministicId() {
  let count = 0;
  return (prefix) => `${prefix}_${++count}`;
}

function fixedNow() {
  return () => "2026-07-10T00:00:00.000Z";
}
