"use strict";

function dedupeIndependentEvidence(rows = []) {
  const external = rows.filter((row) => row?.sourceTrust !== "current_snapshot");
  return dedupeByPublisher(external.length ? external : rows);
}

function dedupeByPublisher(rows = []) {
  const selected = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = independentPublisherKey(row);
    const current = selected.get(key);
    if (!current || evidenceRowScore(row) > evidenceRowScore(current)) {
      selected.set(key, row);
    }
  }
  return Array.from(selected.values());
}

function independentPublisherKey(row = {}) {
  if (row.sourceTrust === "current_snapshot") {
    return "snapshot:current";
  }
  const host = sourceHost(row.url || row.sourcePath);
  if (host) return `web:${host}`;
  const sourceId = clean(row.sourceId);
  if (sourceId) return `source:${sourceId}`;
  return `document:${clean(row.sourcePath) || clean(row.sourceTitle) || "unknown"}`;
}

function evidenceRowScore(row = {}) {
  const trustScore = {
    uploaded_primary: 5,
    official_page: 4,
    media_database: 3,
    search_snippet: 2,
    unknown: 1,
    current_snapshot: 0
  }[row.sourceTrust] || 0;
  const quoteLength = clean(row.quote).length;
  return trustScore * 1000 + Math.min(quoteLength, 500);
}

function sourceHost(value = "") {
  const raw = clean(value);
  if (!raw || !/^https?:\/\//i.test(raw)) return "";
  try {
    return new URL(raw).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function clean(value) {
  return String(value || "").trim();
}

module.exports = {
  dedupeIndependentEvidence,
  independentPublisherKey,
  sourceHost
};
