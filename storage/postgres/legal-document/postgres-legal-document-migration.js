"use strict";

async function importLegacyLegalDocumentState({
  query,
  storage,
  statePath,
  now = () => new Date().toISOString()
} = {}) {
  const state = await storage.readJson(statePath, null);
  if (!state) return { imported: false, reason: "missing-state" };
  const collections = Array.isArray(state.collections) ? state.collections : [];
  const files = Array.isArray(state.files) ? state.files : [];
  const chunks = Array.isArray(state.chunks) ? state.chunks : [];
  const sessions = Array.isArray(state.sessions) ? state.sessions : [];
  const messages = Array.isArray(state.messages) ? state.messages : [];
  if (!collections.length && !files.length && !chunks.length && !sessions.length && !messages.length) {
    return { imported: false, reason: "empty-state" };
  }
  for (const collection of collections) {
    await insertCollection(query, collection, now);
  }
  for (const file of files) {
    await insertFile(query, file, now);
  }
  for (const chunk of chunks) {
    await insertChunk(query, chunk, now);
  }
  for (const session of sessions) {
    await insertSession(query, session, now);
  }
  for (const message of messages) {
    await insertMessage(query, message, now);
  }
  return { imported: true, collections: collections.length, files: files.length, chunks: chunks.length };
}

async function insertCollection(query, collection, now) {
  await query(`
      INSERT INTO legal_collections (id, name, description, owner, visibility, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (id) DO NOTHING
    `, [
      collection.id,
      collection.name || "法律资料库",
      collection.description || "",
      collection.owner || "",
      collection.visibility === "shared" ? "shared" : "private",
      collection.createdAt || now(),
      collection.updatedAt || collection.createdAt || now()
  ]);
}

async function insertFile(query, file, now) {
  await query(`
      INSERT INTO legal_files (
        id, collection_id, name, filename, content_type, jurisdiction, size_bytes,
        status, indexing_status, locator_mode, original_path, extracted_path, error,
        created_at, updated_at
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      ON CONFLICT (id) DO NOTHING
    `, [
      file.id,
      file.collectionId,
      file.name || file.filename || "法律文件",
      file.filename || file.name || "法律文件",
      file.contentType || "application/octet-stream",
      normalizeJurisdiction(file.jurisdiction),
      Number(file.size || 0),
      file.status || "uploaded",
      file.indexingStatus || "pending",
      file.locatorMode || "pending",
      file.originalPath || "",
      file.extractedPath || "",
      file.error || "",
      file.createdAt || now(),
      file.updatedAt || file.createdAt || now()
  ]);
}

async function insertChunk(query, chunk, now) {
  await query(`
      INSERT INTO legal_chunks (
        id, collection_id, file_id, jurisdiction, chunk_index, section_path,
        section_title, section_number, heading, page_number, text, quote, locator,
        embedding_dim, embedding, embedding_json, created_at
      )
      VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15::vector,$16::jsonb,$17)
      ON CONFLICT (id) DO NOTHING
    `, [
      chunk.id,
      chunk.collectionId,
      chunk.fileId,
      normalizeJurisdiction(chunk.jurisdiction),
      Number(chunk.chunkIndex || 0),
      JSON.stringify(Array.isArray(chunk.sectionPath) ? chunk.sectionPath : []),
      chunk.sectionTitle || "",
      chunk.sectionNumber || "",
      chunk.heading || "",
      Number(chunk.pageNumber || 0),
      chunk.text || "",
      chunk.quote || "",
      JSON.stringify(chunk.locator || {}),
      Number(chunk.embeddingDim || (Array.isArray(chunk.embedding) ? chunk.embedding.length : 0)),
      Array.isArray(chunk.embedding) && chunk.embedding.length === 1024 ? vectorLiteral(chunk.embedding) : null,
      JSON.stringify(Array.isArray(chunk.embedding) ? chunk.embedding : []),
      chunk.createdAt || now()
  ]);
}

async function insertSession(query, session, now) {
  await query(`
      INSERT INTO legal_qa_sessions (id, collection_id, title, owner, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (id) DO NOTHING
    `, [
      session.id,
      session.collectionId,
      session.title || "法律问答",
      session.owner || "",
      session.createdAt || now(),
      session.updatedAt || session.createdAt || now()
  ]);
}

async function insertMessage(query, message, now) {
  await query(`
      INSERT INTO legal_qa_messages (id, session_id, role, content, answer, citations, retrieval_trace, created_at)
      VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)
      ON CONFLICT (id) DO NOTHING
    `, [
      message.id,
      message.sessionId,
      message.role || "assistant",
      message.content || "",
      message.answer || "",
      JSON.stringify(Array.isArray(message.citations) ? message.citations : []),
      JSON.stringify(message.retrievalTrace || {}),
      message.createdAt || now()
  ]);
}

function normalizeJurisdiction(value = "") {
  return String(value || "").toLowerCase() === "us" ? "us" : "cn";
}

function vectorLiteral(values = []) {
  return `[${values.map((value) => Number(value) || 0).join(",")}]`;
}

module.exports = { importLegacyLegalDocumentState };
