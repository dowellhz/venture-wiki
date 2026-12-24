"use strict";

const DEFAULT_SUMMARY_LIMIT = 10;
const DEFAULT_PREVIEW_LENGTH = 180;

function buildRetrievalObservation({
  chunks = [],
  files = [],
  hits = [],
  candidates = [],
  keywordHits = [],
  vectorHits = [],
  limit = DEFAULT_SUMMARY_LIMIT
} = {}) {
  const fileById = new Map(files.map((file) => [file.id, file]));
  const selectedIds = new Set(hits.map(chunkKey).filter(Boolean));
  return {
    totalChunkCount: chunks.length,
    chunkFileCount: new Set(chunks.map((chunk) => chunk.fileId).filter(Boolean)).size,
    filesWithoutChunks: files
      .filter((file) => !chunks.some((chunk) => chunk.fileId === file.id))
      .map((file) => ({ fileId: file.id, fileName: file.name || file.filename || "" }))
      .slice(0, limit),
    selectedFileIds: Array.from(new Set(hits.map((hit) => hit.fileId || hit.file?.id || "").filter(Boolean))),
    selectedFileNames: Array.from(new Set(hits.map((hit) => fileNameOf(hit, fileById)).filter(Boolean))),
    candidateFileCount: new Set(candidates.map((hit) => hit.fileId || hit.file?.id || "").filter(Boolean)).size,
    hitFileCount: new Set(hits.map((hit) => hit.fileId || hit.file?.id || "").filter(Boolean)).size,
    fileChunkCounts: summarizeFileChunkCounts({ chunks, files, limit }),
    selectedHitSummaries: summarizeHits(hits, fileById, selectedIds, { limit }),
    candidateSummaries: summarizeHits(candidates, fileById, selectedIds, { limit }),
    keywordCandidateSummaries: summarizeHits(keywordHits, fileById, selectedIds, { limit: Math.min(limit, 6) }),
    vectorCandidateSummaries: summarizeHits(vectorHits, fileById, selectedIds, { limit: Math.min(limit, 6) })
  };
}

function summarizeFileChunkCounts({ chunks = [], files = [], limit = DEFAULT_SUMMARY_LIMIT } = {}) {
  const countByFileId = new Map();
  chunks.forEach((chunk) => {
    const fileId = chunk.fileId || "";
    if (!fileId) return;
    countByFileId.set(fileId, (countByFileId.get(fileId) || 0) + 1);
  });
  const fileById = new Map(files.map((file) => [file.id, file]));
  return Array.from(countByFileId.entries())
    .map(([fileId, chunkCount]) => ({
      fileId,
      fileName: fileById.get(fileId)?.name || fileById.get(fileId)?.filename || "",
      chunkCount
    }))
    .sort((a, b) => b.chunkCount - a.chunkCount || a.fileName.localeCompare(b.fileName))
    .slice(0, limit);
}

function summarizeHits(hits = [], fileById = new Map(), selectedIds = new Set(), { limit = DEFAULT_SUMMARY_LIMIT } = {}) {
  return hits.slice(0, limit).map((hit) => {
    const key = chunkKey(hit);
    return {
      chunkId: hit.id || "",
      fileId: hit.fileId || hit.file?.id || "",
      fileName: fileNameOf(hit, fileById),
      chunkIndex: Number.isFinite(Number(hit.chunkIndex)) ? Number(hit.chunkIndex) : null,
      selected: Boolean(key && selectedIds.has(key)),
      score: roundScore(hit.score),
      vectorScore: roundScore(hit.vectorScore),
      keywordScore: roundScore(hit.keywordScore),
      exactScore: roundScore(hit.exactScore),
      directionScore: roundScore(hit.directionScore),
      sectionNumber: hit.sectionNumber || "",
      sectionTitle: hit.sectionTitle || hit.heading || "",
      textPreview: previewText(hit.text || hit.quote || "")
    };
  });
}

function fileNameOf(hit = {}, fileById = new Map()) {
  const file = hit.file || fileById.get(hit.fileId);
  return file?.name || file?.filename || hit.title || "";
}

function chunkKey(hit = {}) {
  return hit.id || (hit.fileId ? `${hit.fileId}:${hit.chunkIndex || 0}` : "");
}

function roundScore(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(4)) : null;
}

function previewText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, DEFAULT_PREVIEW_LENGTH);
}

module.exports = {
  buildRetrievalObservation,
  summarizeFileChunkCounts,
  summarizeHits
};
