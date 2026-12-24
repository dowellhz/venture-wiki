"use strict";

const { normalizeResultUrls } = require("./result-url-normalizer.js");
const { applyResultHostPolicy, limitResultsPerHost } = require("./result-host-policy.js");
const { deduplicateSearchResults } = require("./result-deduplicator.js");
const { rankSearchResults } = require("./result-ranker.js");

class SearchResultPipeline {
  constructor({ rankingMode = "interleave", engineWeights = {}, hostPolicy = {}, maxResultsPerHost = 0 } = {}) {
    this.updateConfig({ rankingMode, engineWeights, hostPolicy, maxResultsPerHost });
  }

  updateConfig(config = {}) {
    if (Object.prototype.hasOwnProperty.call(config, "rankingMode")) this.rankingMode = normalizeRankingMode(config.rankingMode);
    if (config.engineWeights) this.engineWeights = normalizeEngineWeights(config.engineWeights);
    if (config.hostPolicy) this.hostPolicy = { ...config.hostPolicy };
    if (Object.prototype.hasOwnProperty.call(config, "maxResultsPerHost")) this.maxResultsPerHost = nonNegativeInt(config.maxResultsPerHost, 0);
  }

  process(resultSets = []) {
    const positioned = interleaveResultSets(addResultPositions(resultSets));
    const normalized = normalizeResultUrls(positioned);
    const filtered = applyResultHostPolicy(normalized, this.hostPolicy);
    const deduplicated = deduplicateSearchResults(filtered);
    const ranked = rankSearchResults(deduplicated, { mode: this.rankingMode, engineWeights: this.engineWeights });
    return limitResultsPerHost(ranked, this.rankingMode === "rrf" ? this.maxResultsPerHost : 0);
  }

  status() {
    return {
      rankingMode: this.rankingMode,
      engineWeights: { ...this.engineWeights },
      maxResultsPerHost: this.maxResultsPerHost
    };
  }
}

function addResultPositions(resultSets = []) {
  return (Array.isArray(resultSets) ? resultSets : []).filter(Array.isArray).map((items) => items.map((result, index) => {
    const engine = String(result?.engine || result?.engines?.[0] || "");
    return {
      ...result,
      positions: { ...(result?.positions || {}), ...(engine ? { [engine]: index + 1 } : {}) }
    };
  }));
}

function interleaveResultSets(resultSets = []) {
  const sets = resultSets.filter(Array.isArray);
  const results = [];
  const maxLength = Math.max(0, ...sets.map((items) => items.length));
  for (let index = 0; index < maxLength; index += 1) {
    for (const items of sets) {
      if (items[index]) results.push(items[index]);
    }
  }
  return results;
}

function normalizeRankingMode(value) {
  return String(value || "").trim().toLowerCase() === "rrf" ? "rrf" : "interleave";
}

function normalizeEngineWeights(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([engine, weight]) => [String(engine).trim().toLowerCase(), Number(weight)]).filter(([engine, weight]) => engine && Number.isFinite(weight) && weight > 0));
}

function nonNegativeInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function createSearchResultPipeline(options = {}) {
  return new SearchResultPipeline(options);
}

module.exports = {
  SearchResultPipeline,
  addResultPositions,
  createSearchResultPipeline,
  interleaveResultSets,
  normalizeEngineWeights,
  normalizeRankingMode
};
