"use strict";

const { createHash } = require("node:crypto");

function buildDocumentId(sourceId, name) {
  return `${sourceId}:${stableHash(name).slice(0, 12)}`;
}

function buildChunkId(documentId, index) {
  return `${documentId}:chunk:${index}`;
}

function stableHash(value) {
  return createHash("sha256").update(String(value || "")).digest("hex");
}

function estimateTokens(text) {
  return Math.ceil(String(text || "").length / 2);
}

module.exports = { buildDocumentId, buildChunkId, stableHash, estimateTokens };
