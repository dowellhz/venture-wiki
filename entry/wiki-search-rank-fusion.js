"use strict";

const {
  DEFAULT_RRF_K,
  fuseRankedLists
} = require("../shared/reciprocal-rank-fusion.js");

const SEARCH_CHANNEL_PRIORITY = ["text", "us-text", "vector"];

function fuseWikiSearchRankings(rankings = [], { query = "", limit = 8, k = DEFAULT_RRF_K } = {}) {
  const preparedRankings = rankings
    .map((ranking) => ({
      method: ranking?.method,
      items: (ranking?.items || []).map((item) => ({
        ...item,
        fusionKey: buildWikiSearchFusionKey(item),
        titleMatch: item.titleMatch || classifyTitleMatch(query, [item.title])
      }))
    }))
    .filter((ranking) => ranking.items.length);
  const fused = fuseRankedLists(preparedRankings, {
    k,
    keyOf: (item) => item.fusionKey,
    sourcePriority: SEARCH_CHANNEL_PRIORITY,
    sourceTypeOf: (item) => item.method
  });
  const exactTitleBoost = 1 / (normalizeRrfK(k) + 1);

  return fused
    .map((item) => {
      const titleMatchBoost = item.titleMatch === "exact" ? exactTitleBoost : 0;
      return {
        ...item,
        score: item.rrfScore + titleMatchBoost,
        rrfBaseScore: item.rrfScore,
        rrfScore: item.rrfScore + titleMatchBoost,
        titleMatchBoost,
        scoreKind: "rrf"
      };
    })
    .sort((left, right) => Number(right.score || 0) - Number(left.score || 0))
    .slice(0, normalizeLimit(limit));
}

function buildWikiSearchFusionKey(item = {}) {
  const usCompanyId = String(item.usCompanyId || "").trim();
  if (usCompanyId) return `us:${usCompanyId}`;
  const entryId = String(item.entryId || "").trim();
  if (entryId) return `entry:${entryId}`;
  const sourceId = String(item.sourceId || "").trim();
  if (sourceId) return `source:${sourceId}`;
  const title = normalizeSearchText(item.title);
  return title ? `title:${title}` : "";
}

function classifyTitleMatch(query, candidates = []) {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return "none";
  const normalizedCandidates = candidates
    .map(normalizeSearchText)
    .filter(Boolean);
  if (normalizedCandidates.includes(normalizedQuery)) return "exact";
  return normalizedCandidates.some((candidate) => candidate.includes(normalizedQuery) || normalizedQuery.includes(candidate))
    ? "partial"
    : "none";
}

function normalizeSearchText(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
}

function normalizeLimit(value) {
  return Math.min(20, Math.max(1, Number(value) || 8));
}

function normalizeRrfK(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_RRF_K;
}

module.exports = {
  SEARCH_CHANNEL_PRIORITY,
  buildWikiSearchFusionKey,
  classifyTitleMatch,
  fuseWikiSearchRankings,
  normalizeSearchText
};
