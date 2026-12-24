"use strict";

function deduplicateSearchResults(results = []) {
  const byUrl = new Map();
  for (const result of Array.isArray(results) ? results : []) {
    const key = String(result?.url || "");
    if (!key) continue;
    const existing = byUrl.get(key);
    if (!existing) {
      byUrl.set(key, normalizeProvenance(result));
      continue;
    }
    byUrl.set(key, mergeSearchResults(existing, result));
  }
  return Array.from(byUrl.values());
}

function mergeSearchResults(existing, incoming) {
  const next = normalizeProvenance(incoming);
  return {
    ...existing,
    content: String(existing.content || "").length >= String(next.content || "").length ? existing.content : next.content,
    publishedDate: existing.publishedDate || next.publishedDate || "",
    type: existing.type === "web" && next.type !== "web" ? next.type : existing.type,
    thumbnail: existing.thumbnail || next.thumbnail || "",
    doi: existing.doi || next.doi || "",
    metadata: { ...(next.metadata || {}), ...(existing.metadata || {}) },
    engines: Array.from(new Set([...(existing.engines || []), ...(next.engines || [])])),
    positions: { ...(existing.positions || {}), ...(next.positions || {}) },
    rankingSignals: Array.from(new Set([...(existing.rankingSignals || []), ...(next.rankingSignals || [])])),
    sourceWeight: Math.max(Number(existing.sourceWeight) || 0, Number(next.sourceWeight) || 0)
  };
}

function normalizeProvenance(result = {}) {
  const engine = String(result.engine || "");
  return {
    ...result,
    engines: Array.from(new Set([...(result.engines || []), engine].filter(Boolean))),
    positions: { ...(result.positions || {}) },
    rankingSignals: Array.from(new Set(result.rankingSignals || []))
  };
}

module.exports = { deduplicateSearchResults, mergeSearchResults, normalizeProvenance };
