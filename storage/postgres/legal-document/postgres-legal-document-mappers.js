"use strict";

const { normalizeLegalCollectionVisibility } = require("../../../legal-document/legal-collection-access.js");

const path = require("node:path");

function mapCollection(row = {}) {
  return {
    id: row.id,
    name: row.name || "",
    description: row.description || "",
    owner: row.owner || "",
    visibility: normalizeLegalCollectionVisibility(row.visibility),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    fileCount: Number(row.file_count || 0)
  };
}

function mapFile(row = {}) {
  return sanitizeFile({
    id: row.id,
    collectionId: row.collection_id,
    name: row.name || "",
    filename: row.filename || row.name || "",
    contentType: row.content_type || "application/octet-stream",
    jurisdiction: row.jurisdiction || "cn",
    size: Number(row.size_bytes || 0),
    status: row.status || "uploaded",
    indexingStatus: row.indexing_status || "pending",
    locatorMode: row.locator_mode || "pending",
    originalPath: row.original_path || "",
    extractedPath: row.extracted_path || "",
    indexRevision: row.index_revision || "",
    error: row.error || "",
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  });
}

function sanitizeFile(file = {}) {
  return { ...file, extractedText: undefined };
}

function mapChunk(row = {}) {
  return {
    id: row.id,
    collectionId: row.collection_id,
    fileId: row.file_id,
    documentId: row.document_id || "",
    jurisdiction: row.jurisdiction || "cn",
    chunkIndex: Number(row.chunk_index || 0),
    sectionPath: normalizeSectionPath(row.section_path),
    sectionTitle: row.section_title || "",
    sectionNumber: row.section_number || "",
    heading: row.heading || "",
    pageNumber: Number(row.page_number || 0),
    text: row.text || "",
    quote: row.quote || "",
    locator: row.locator || {},
    embedding: normalizeEmbedding(row.embedding_json),
    embeddingDim: Number(row.embedding_dim || 0),
    createdAt: toIso(row.created_at)
  };
}

function mapSession(row = {}) {
  return {
    id: row.id,
    collectionId: row.collection_id,
    title: row.title || "法律问答",
    owner: row.owner || "",
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapMessage(row = {}) {
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role || "assistant",
    content: row.content || "",
    answer: row.answer || "",
    citations: Array.isArray(row.citations) ? row.citations : [],
    retrievalTrace: normalizeOptionalObject(row.retrieval_trace),
    createdAt: toIso(row.created_at)
  };
}

function normalizeOptionalObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.keys(value).length ? value : null;
}

function normalizeSectionPath(value = []) {
  return Array.isArray(value)
    ? value.map((item) => ({
      level: item?.level || "",
      number: item?.number || "",
      title: item?.title || "",
      raw: item?.raw || ""
    }))
    : [];
}

function normalizeEmbedding(value = []) {
  return Array.isArray(value) ? value.map((item) => Number(item) || 0) : [];
}

function vectorLiteral(values = []) {
  return `[${values.map((value) => Number(value) || 0).join(",")}]`;
}

function sanitizeFilename(value) {
  const name = path.basename(String(value || "uploaded-file")).replace(/[\/\\:*?"<>|]/g, "_");
  return name || "uploaded-file";
}

function toIso(value) {
  if (!value) return "";
  return typeof value?.toISOString === "function" ? value.toISOString() : String(value);
}

module.exports = {
  mapCollection,
  mapFile,
  sanitizeFile,
  mapChunk,
  mapSession,
  mapMessage,
  normalizeSectionPath,
  vectorLiteral,
  sanitizeFilename
};
