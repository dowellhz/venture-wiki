"use strict";

const DEFAULT_RRF_K = 60;

function fuseRankedLists(rankings = [], options = {}) {
  const k = normalizeRrfK(options.k);
  const keyOf = typeof options.keyOf === "function" ? options.keyOf : defaultKeyOf;
  const sourcePriority = Array.isArray(options.sourcePriority) ? options.sourcePriority : [];
  const sourceTypeOf = typeof options.sourceTypeOf === "function"
    ? options.sourceTypeOf
    : (item) => String(item?.sourceType || "");
  const fused = new Map();
  let sequence = 0;

  for (const ranking of rankings) {
    const method = String(ranking?.method || "").trim() || "unknown";
    const seenInRanking = new Set();
    let uniqueRank = 0;
    for (const item of ranking?.items || []) {
      const key = String(keyOf(item) || "").trim();
      if (!key || seenInRanking.has(key)) continue;
      seenInRanking.add(key);
      uniqueRank += 1;
      const rank = uniqueRank;
      const contribution = 1 / (k + rank);
      const existing = fused.get(key);
      if (!existing) {
        fused.set(key, {
          item: withRetrievalScore(item),
          firstSeen: sequence,
          bestRank: rank,
          rrfScore: contribution,
          ranks: { [method]: rank },
          methods: [method]
        });
        sequence += 1;
        continue;
      }
      existing.rrfScore += contribution;
      const previousBestRank = existing.bestRank;
      existing.bestRank = Math.min(existing.bestRank, rank);
      existing.ranks[method] = rank;
      if (!existing.methods.includes(method)) existing.methods.push(method);
      if (shouldReplaceRepresentative(existing.item, item, rank, previousBestRank, sourcePriority, sourceTypeOf)) {
        existing.item = withRetrievalScore(item);
      }
    }
  }

  return Array.from(fused.values())
    .sort((left, right) => compareFusedItems(left, right, sourcePriority, sourceTypeOf))
    .map((result) => ({
      ...result.item,
      score: result.rrfScore,
      rrfScore: result.rrfScore,
      rrfRanks: result.ranks,
      retrievalMethods: result.methods,
      rrfMatchCount: result.methods.length
    }));
}

function compareFusedItems(left, right, sourcePriority, sourceTypeOf) {
  return (right.rrfScore - left.rrfScore)
    || (right.methods.length - left.methods.length)
    || (left.bestRank - right.bestRank)
    || (sourcePriorityIndex(left.item, sourcePriority, sourceTypeOf)
      - sourcePriorityIndex(right.item, sourcePriority, sourceTypeOf))
    || (left.firstSeen - right.firstSeen);
}

function shouldReplaceRepresentative(current, candidate, candidateRank, bestRank, sourcePriority, sourceTypeOf) {
  if (candidateRank < bestRank) return true;
  if (candidateRank > bestRank) return false;
  return sourcePriorityIndex(candidate, sourcePriority, sourceTypeOf)
    < sourcePriorityIndex(current, sourcePriority, sourceTypeOf);
}

function sourcePriorityIndex(item, sourcePriority, sourceTypeOf) {
  const index = sourcePriority.indexOf(sourceTypeOf(item));
  return index >= 0 ? index : sourcePriority.length;
}

function withRetrievalScore(item) {
  return {
    ...item,
    retrievalScore: Number(item?.score || 0)
  };
}

function defaultKeyOf(item) {
  return item?.fusionKey || item?.id || "";
}

function normalizeRrfK(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_RRF_K;
}

module.exports = {
  DEFAULT_RRF_K,
  fuseRankedLists
};
