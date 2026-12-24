"use strict";

const { mapSession, mapMessage } = require("./postgres-legal-document-mappers.js");

function createPostgresLegalDocumentSessionStore({ query, ensureSchema, getCollection, touchCollection, now, id }) {
  async function getSessionById(sessionId) {
    const result = await query("SELECT * FROM legal_qa_sessions WHERE id = $1 LIMIT 1", [sessionId]);
    return result.rows[0] ? mapSession(result.rows[0]) : null;
  }
  async function listMessages(sessionId) {
    const result = await query(`SELECT * FROM legal_qa_messages WHERE session_id = $1 ORDER BY created_at ASC, id`, [sessionId]);
    return result.rows.map(mapMessage);
  }
  async function createSession(collectionId, input = {}) {
    await ensureSchema();
    const at = now();
    const session = {
      id: id("legal_session"), collectionId, title: input.title || "法律问答",
      owner: input.owner || "", createdAt: at, updatedAt: at
    };
    await query(`INSERT INTO legal_qa_sessions (id, collection_id, title, owner, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6)`,
      [session.id, session.collectionId, session.title, session.owner, session.createdAt, session.updatedAt]);
    await touchCollection(collectionId);
    return session;
  }
  async function createMessage(sessionId, input = {}) {
    await ensureSchema();
    const at = now();
    const message = {
      id: id("legal_msg"), sessionId, role: input.role || "assistant", content: input.content || "",
      answer: input.answer || "", citations: Array.isArray(input.citations) ? input.citations : [],
      retrievalTrace: input.retrievalTrace || null, createdAt: at
    };
    await query(`INSERT INTO legal_qa_messages (id, session_id, role, content, answer, citations, retrieval_trace, created_at) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)`, [
      message.id, message.sessionId, message.role, message.content, message.answer,
      JSON.stringify(message.citations), JSON.stringify(message.retrievalTrace || {}), message.createdAt
    ]);
    const session = await getSessionById(sessionId);
    if (session) {
      await query("UPDATE legal_qa_sessions SET updated_at = $2 WHERE id = $1", [sessionId, at]);
      await touchCollection(session.collectionId);
    }
    return message;
  }
  async function getSession(sessionId, { actor = "" } = {}) {
    await ensureSchema();
    const result = await query(`
      SELECT s.* FROM legal_qa_sessions s JOIN legal_collections c ON c.id = s.collection_id
      WHERE s.id = $1
        AND (c.owner = '' OR c.owner = $2 OR c.visibility = 'shared' OR $2 IN ('admin', 'system-worker'))
        AND (s.owner = '' OR s.owner = $2 OR $2 IN ('admin', 'system-worker'))
      LIMIT 1
    `, [sessionId, String(actor || "")]);
    const session = result.rows[0] ? mapSession(result.rows[0]) : null;
    return session ? { ...session, messages: await listMessages(session.id) } : null;
  }
  async function clearSessionMessages(sessionId) {
    await ensureSchema();
    const session = await getSessionById(sessionId);
    if (!session) return null;
    const at = now();
    await query("DELETE FROM legal_qa_messages WHERE session_id = $1", [sessionId]);
    await query("UPDATE legal_qa_sessions SET updated_at = $2 WHERE id = $1", [sessionId, at]);
    await touchCollection(session.collectionId);
    return { ...session, updatedAt: at, messages: [] };
  }
  async function listSessions(collectionId, { actor = "" } = {}) {
    if (!await getCollection(collectionId, { actor })) return null;
    const result = await query(`
      SELECT s.*, COUNT(m.id)::int AS message_count FROM legal_qa_sessions s
      LEFT JOIN legal_qa_messages m ON m.session_id = s.id
      WHERE s.collection_id = $1 AND (s.owner = '' OR s.owner = $2 OR $2 IN ('admin', 'system-worker'))
      GROUP BY s.id ORDER BY s.updated_at DESC, s.id
    `, [collectionId, String(actor || "")]);
    return result.rows.map((row) => ({
      ...mapSession(row), messageCount: Number(row.message_count || 0),
      lastMessageAt: row.updated_at ? row.updated_at.toISOString?.() || row.updated_at : ""
    }));
  }
  async function getMessage(messageId, { actor = "" } = {}) {
    await ensureSchema();
    const result = await query(`
      SELECT m.* FROM legal_qa_messages m JOIN legal_qa_sessions s ON s.id = m.session_id
      JOIN legal_collections c ON c.id = s.collection_id WHERE m.id = $1
      AND (c.owner = '' OR c.owner = $2 OR c.visibility = 'shared' OR $2 IN ('admin', 'system-worker'))
      AND (s.owner = '' OR s.owner = $2 OR $2 IN ('admin', 'system-worker')) LIMIT 1
    `, [messageId, String(actor || "")]);
    return result.rows[0] ? mapMessage(result.rows[0]) : null;
  }
  return { createSession, createMessage, getSession, clearSessionMessages, listSessions, getMessage };
}

module.exports = { createPostgresLegalDocumentSessionStore };
