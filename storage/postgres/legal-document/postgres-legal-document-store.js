"use strict";

const path = require("node:path");
const { createNodeFileStorage } = require("../../../shared/node-file-storage.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { importLegacyLegalDocumentState } = require("./postgres-legal-document-migration.js");
const { createPostgresLegalDocumentFileContentStore } = require("./postgres-legal-document-file-content-store.js");
const { createPostgresLegalDocumentSessionStore } = require("./postgres-legal-document-session-store.js");
const { createPostgresLegalCollectionStore } = require("./postgres-legal-collection-store.js");
const {
  mapFile,
  sanitizeFile,
  mapChunk,
  normalizeSectionPath,
  vectorLiteral
} = require("./postgres-legal-document-mappers.js");

async function readLegalFileById(query, fileId) {
  const result = await query("SELECT * FROM legal_files WHERE id = $1 LIMIT 1", [fileId]);
  return result.rows[0] ? mapFile(result.rows[0]) : null;
}

function createPostgresLegalDocumentStore({
  query,
  withClient,
  ensureSchema: ensureBaseSchema = async () => true,
  rootDir = process.cwd(),
  storage = createNodeFileStorage(),
  now = () => new Date().toISOString(),
  id = defaultId
} = {}) {
  if (typeof query !== "function") throw new Error("query is required");
  if (typeof withClient !== "function") throw new Error("withClient is required");
  const baseDir = path.join(rootDir, "data", "legal-documents");
  const statePath = path.join(baseDir, "state.json");
  const fileDir = path.join(baseDir, "files");
  let schemaReady = false;
  const getFileById = (fileId) => readLegalFileById(query, fileId);
  const touchCollection = (collectionId) =>
    query("UPDATE legal_collections SET updated_at = $2 WHERE id = $1", [collectionId, now()]);

  async function ensureSchema() {
    if (schemaReady) return true;
    await ensureBaseSchema();
    await importLegacyLegalDocumentState({ query, storage, statePath, now });
    schemaReady = true;
    return true;
  }
  const collectionStore = createPostgresLegalCollectionStore({ query, ensureSchema, now, id });
  const { getCollection } = collectionStore;

  async function listFiles(collectionId, { actor = "" } = {}) {
    const collection = await getCollection(collectionId, { actor });
    if (!collection) return null;
    const result = await query(`
      SELECT * FROM legal_files
      WHERE collection_id = $1
      ORDER BY created_at DESC, id
    `, [collectionId]);
    return result.rows.map(mapFile);
  }

  async function createFile(collectionId, input = {}) {
    await ensureSchema();
    const at = now();
    const file = {
      id: id("legal_file"),
      collectionId,
      name: input.name,
      filename: input.filename || input.name,
      contentType: input.contentType || "application/octet-stream",
      jurisdiction: input.jurisdiction || "cn",
      size: Number(input.size || 0),
      status: input.status || "uploaded",
      indexingStatus: input.indexingStatus || "pending",
      locatorMode: input.locatorMode || "pending",
      originalPath: input.originalPath || "",
      extractedPath: input.extractedPath || "",
      indexRevision: input.indexRevision || "",
      error: input.error || "",
      createdAt: at,
      updatedAt: at
    };
    await query(`
      INSERT INTO legal_files (
        id, collection_id, name, filename, content_type, jurisdiction, size_bytes,
        status, indexing_status, locator_mode, original_path, extracted_path, error,
        created_at, updated_at
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
    `, [
      file.id, file.collectionId, file.name, file.filename, file.contentType, file.jurisdiction, file.size,
      file.status, file.indexingStatus, file.locatorMode, file.originalPath, file.extractedPath, file.error,
      file.createdAt, file.updatedAt
    ]);
    await touchCollection(collectionId);
    return file;
  }

  async function updateFile(fileId, patch = {}) {
    await ensureSchema();
    const current = await getFileById(fileId);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: now() };
    await query(`
      UPDATE legal_files SET
        name = $2,
        filename = $3,
        content_type = $4,
        jurisdiction = $5,
        size_bytes = $6,
        status = $7,
        indexing_status = $8,
        locator_mode = $9,
        original_path = $10,
        extracted_path = $11,
        index_revision = $12,
        error = $13,
        updated_at = $14
      WHERE id = $1
    `, [
      next.id, next.name, next.filename, next.contentType, next.jurisdiction, next.size,
      next.status, next.indexingStatus, next.locatorMode, next.originalPath, next.extractedPath,
      next.indexRevision, next.error, next.updatedAt
    ]);
    await touchCollection(next.collectionId);
    return sanitizeFile(next);
  }

  async function getFile(fileId, { actor = "" } = {}) {
    await ensureSchema();
    const result = await query(`
      SELECT f.*
      FROM legal_files f
      JOIN legal_collections c ON c.id = f.collection_id
      WHERE f.id = $1
        AND (c.owner = '' OR c.owner = $2 OR c.visibility = 'shared' OR $2 IN ('admin', 'system-worker'))
      LIMIT 1
    `, [fileId, String(actor || "")]);
    return result.rows[0] ? mapFile(result.rows[0]) : null;
  }

  async function deleteFile(fileId) {
    await ensureSchema();
    const file = await getFileById(fileId);
    if (!file) return null;
    await withClient((client) => withTransaction(client, async (tx) => {
      await tx.query("DELETE FROM legal_files WHERE id = $1", [fileId]);
      await tx.query("UPDATE legal_collections SET updated_at = $2 WHERE id = $1", [file.collectionId, now()]);
    }));
    await storage.removePath?.(path.join(fileDir, fileId));
    return sanitizeFile(file);
  }

  async function replaceChunks(fileId, chunks = [], { indexRevision = "" } = {}) {
    await ensureSchema();
    const file = await getFileById(fileId);
    if (!file) return [];
    await withClient((client) => withTransaction(client, async (tx) => {
      await tx.query("DELETE FROM legal_chunks WHERE file_id = $1", [fileId]);
      for (const [index, chunk] of chunks.entries()) {
        await tx.query(`
          INSERT INTO legal_chunks (
            id, collection_id, file_id, jurisdiction, chunk_index, section_path,
            section_title, section_number, heading, page_number, text, quote, locator,
            embedding_dim, embedding, embedding_json, created_at
          )
          VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15::vector,$16::jsonb,$17)
        `, [
          chunk.id || id("legal_chunk"),
          file.collectionId,
          fileId,
          file.jurisdiction || "cn",
          index,
          JSON.stringify(normalizeSectionPath(chunk.sectionPath)),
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
          now()
        ]);
      }
      if (indexRevision) {
        await tx.query("UPDATE legal_files SET index_revision = $2, updated_at = $3 WHERE id = $1", [
          fileId, String(indexRevision), now()
        ]);
      }
    }));
    return listChunks({ collectionId: file.collectionId });
  }

  async function listChunks({ collectionId = "", fileId = "" } = {}) {
    await ensureSchema();
    const result = await query(`
      SELECT *
      FROM legal_chunks
      WHERE ($1 = '' OR collection_id = $1)
        AND ($2 = '' OR file_id = $2)
      ORDER BY file_id, chunk_index
    `, [collectionId, fileId]);
    return result.rows.map(mapChunk);
  }

  async function getChunk(chunkId) {
    await ensureSchema();
    const result = await query("SELECT * FROM legal_chunks WHERE id = $1 LIMIT 1", [chunkId]);
    return result.rows[0] ? mapChunk(result.rows[0]) : null;
  }

  const {
    saveOriginalFile,
    saveExtractedText,
    readFileContent,
    readOriginalFile
  } = createPostgresLegalDocumentFileContentStore({ fileDir, storage, getFileById });
  const sessionStore = createPostgresLegalDocumentSessionStore({
    query, ensureSchema, getCollection, touchCollection, now, id
  });

  return {
    ...collectionStore,
    listFiles, createFile, updateFile,
    getFile, deleteFile, saveOriginalFile, saveExtractedText, replaceChunks, listChunks, getChunk,
    readFileContent, readOriginalFile, ...sessionStore
  };
}

function defaultId(prefix = "legal") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

module.exports = { createPostgresLegalDocumentStore };
