"use strict";

function rankSearchResults(results = [], { mode = "interleave", engineWeights = {}, rrfConstant = 60 } = {}) {
  if (mode !== "rrf") return results.map((result) => ({ ...result, score: Number(result.score) || 0 }));
  const constant = Math.max(1, Number(rrfConstant) || 60);
  return results.map((result) => {
    const positions = result.positions || {};
    const engines = Object.keys(positions);
    const reciprocalScore = engines.reduce((score, engine) => {
      const weight = positiveNumber(engineWeights[engine], 1);
      const rank = Math.max(1, Number(positions[engine]) || 1);
      return score + (weight / (constant + rank));
    }, 0);
    const consensus = Math.max(0, engines.length - 1) * 0.005;
    const score = reciprocalScore + consensus + (Number(result.sourceWeight) || 0);
    const rankingSignals = [...(result.rankingSignals || [])];
    if (engines.length > 1) rankingSignals.push("multi_engine_consensus");
    return { ...result, score, rankingSignals: Array.from(new Set(rankingSignals)) };
  }).sort((left, right) => right.score - left.score || bestPosition(left) - bestPosition(right));
}

function bestPosition(result) {
  const values = Object.values(result.positions || {}).map(Number).filter(Number.isFinite);
  return values.length ? Math.min(...values) : Number.MAX_SAFE_INTEGER;
}

function positiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = { bestPosition, rankSearchResults };
