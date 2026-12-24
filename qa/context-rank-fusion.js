const path = require("node:path");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");
const {
  DEFAULT_RRF_K,
  fuseRankedLists
} = require("../shared/reciprocal-rank-fusion.js");

function fuseContextRankings(rankings = [], options = {}) {
  const sourcePriority = Array.isArray(options.sourcePriority) ? options.sourcePriority : [];
  return fuseRankedLists(
    rankings.map((ranking) => ({
      method: ranking?.method,
      items: ranking?.contexts
    })),
    {
      k: options.k,
      keyOf: buildContextFusionKey,
      sourcePriority
    }
  );
}

function buildContextFusionKey(context = {}) {
  const explicit = String(context.fusionKey || "").trim();
  if (explicit) return explicit;
  const documentId = String(context.documentId || context.document_id || "").trim();
  if (documentId) return `document:${documentId}`;
  const markdownPath = normalizePath(context.markdownPath);
  if (markdownPath) return `path:${markdownPath}`;
  const url = normalizeUrl(context.url || context.sourceUrl || context.href);
  if (url) return `url:${url}`;
  const sourceId = String(context.sourceId || "").trim();
  const textKey = normalizeTextKey(context.text);
  if (sourceId && textKey) return `source:${sourceId}:text:${textKey}`;
  const id = String(context.id || "").trim();
  if (id) return `context:${id}`;
  return `text:${textKey}`;
}

function buildSourceDocumentFusionKey(sourceId, documentRef) {
  const source = String(sourceId || "").trim();
  const reference = String(documentRef || "").trim();
  const url = normalizeUrl(reference);
  if (url) return `source:${source}:url:${url}`;
  const basename = path.basename(reference).toLowerCase().replace(/\.(?:md|txt)$/i, "");
  return `source:${source}:document:${basename || "unknown"}`;
}

function normalizePath(value) {
  return String(value || "").trim().replace(/\\/g, "/").replace(/\/+/g, "/").toLowerCase();
}

function normalizeUrl(value) {
  return sourceUrlComparisonKey(value);
}

function normalizeTextKey(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 240);
}

module.exports = {
  DEFAULT_RRF_K,
  buildContextFusionKey,
  buildSourceDocumentFusionKey,
  fuseContextRankings
};
