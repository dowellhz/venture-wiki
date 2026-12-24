"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresLegalDocumentSessionStore } = require("../storage/postgres/legal-document/postgres-legal-document-session-store.js");

function createFixture() {
  const queries = [];
  const touched = [];
  const sessionRow = {
    id: "session-1", collection_id: "collection-1", title: "问答", owner: "alice",
    created_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-01-01T00:00:00.000Z"
  };
  const messageRow = {
    id: "message-1", session_id: "session-1", role: "user", content: "问题",
    answer: "", citations: [], retrieval_trace: {}, created_at: "2026-01-01T00:00:00.000Z"
  };
  const query = async (sql, params) => {
    queries.push({ sql, params });
    if (/COUNT\(m\.id\)/.test(sql)) return { rows: [{ ...sessionRow, message_count: 2 }] };
    if (/FROM legal_qa_messages m JOIN/.test(sql)) return { rows: params[0] === "missing" ? [] : [messageRow] };
    if (/FROM legal_qa_messages WHERE/.test(sql)) return { rows: [messageRow] };
    if (/FROM legal_qa_sessions s JOIN/.test(sql)) return { rows: params[0] === "missing" ? [] : [sessionRow] };
    if (/SELECT \* FROM legal_qa_sessions/.test(sql)) return { rows: params[0] === "missing" ? [] : [sessionRow] };
    return { rows: [] };
  };
  let sequence = 0;
  const store = createPostgresLegalDocumentSessionStore({
    query, ensureSchema: async () => {}, getCollection: async (id) => id === "collection-1" ? { id } : null,
    touchCollection: async (id) => touched.push(id), now: () => "2026-02-01T00:00:00.000Z",
    id: (prefix) => `${prefix}-${++sequence}`
  });
  return { store, queries, touched };
}

test("legal session store creates sessions and messages with collection touch", async () => {
  const { store, queries, touched } = createFixture();
  const session = await store.createSession("collection-1", { title: "新会话", owner: "alice" });
  assert.equal(session.id, "legal_session-1");
  const message = await store.createMessage("session-1", { role: "user", content: "问题", citations: [{ id: 1 }] });
  assert.equal(message.id, "legal_msg-2");
  assert.deepEqual(message.citations, [{ id: 1 }]);
  assert.equal(queries.some(({ sql }) => sql.includes("UPDATE legal_qa_sessions")), true);
  assert.deepEqual(touched, ["collection-1", "collection-1"]);
});

test("legal session store reads, lists and clears authorized session data", async () => {
  const { store, queries } = createFixture();
  const session = await store.getSession("session-1", { actor: "alice" });
  assert.equal(session.messages[0].content, "问题");
  assert.equal(await store.getSession("missing"), null);
  const sessions = await store.listSessions("collection-1", { actor: "alice" });
  assert.equal(sessions[0].messageCount, 2);
  assert.equal(sessions[0].lastMessageAt, "2026-01-01T00:00:00.000Z");
  assert.equal(await store.listSessions("missing"), null);
  assert.equal((await store.getMessage("message-1")).id, "message-1");
  assert.equal(await store.getMessage("missing"), null);
  assert.equal((await store.clearSessionMessages("session-1")).messages.length, 0);
  assert.equal(await store.clearSessionMessages("missing"), null);
  assert.equal(queries.some(({ sql }) => sql.includes("DELETE FROM legal_qa_messages")), true);
});
