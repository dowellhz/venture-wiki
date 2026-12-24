"use strict";

const {
  normalizeClaim,
  normalizeCoverage,
  normalizeSource
} = require("./meeting-sum-contract.js");

function createMeetingSumEvidenceService({
  now = () => new Date().toISOString()
} = {}) {
  function normalizeBundle({
    document = {},
    documentAnalysis = {},
    research = {},
    researchAnalysis = {}
  } = {}) {
    const sources = dedupeSources([
      document.source,
      ...(research.sources || []),
      ...(researchAnalysis.sources || [])
    ], now);
    const allowedSourceIds = new Set(sources.map((source) => source.id));
    const claims = dedupeClaims([
      ...(documentAnalysis.claims || []),
      ...(researchAnalysis.claims || [])
    ].map((claim) => normalizeClaim(claim, { now }))
      .map((claim) => ({
        ...claim,
        sourceRefs: claim.sourceRefs.filter((id) => allowedSourceIds.has(id))
      }))
      .filter((claim) => claim.text && claim.sourceRefs.length));
    const coverage = mergeCoverage([
      ...(documentAnalysis.coverage || []),
      ...(research.coverage || [])
    ]);
    return {
      sources,
      claims,
      coverage,
      sourceIds: sources.map((source) => source.id),
      rejectedSourceIds: uniqueStrings(researchAnalysis.rejectedSourceIds),
      withheldSourceIds: uniqueStrings(researchAnalysis.withheldSourceIds)
    };
  }

  return { normalizeBundle };
}

function dedupeSources(values = [], now = () => new Date().toISOString()) {
  const byKey = new Map();
  for (const value of values.filter(Boolean)) {
    const source = normalizeSource(value, { now });
    if (!source.id) continue;
    const key = source.url || `${source.filename}:${source.page || ""}` || source.id;
    const current = byKey.get(key);
    if (!current || sourceStrength(source) > sourceStrength(current)) byKey.set(key, source);
  }
  return [...byKey.values()];
}

function dedupeClaims(values = []) {
  const byKey = new Map();
  for (const claim of values.filter(Boolean)) {
    const key = [
      claim.subjectId,
      claim.domain,
      claim.metric,
      valueKey(claim.value),
      claim.unit,
      claim.currency,
      claim.period,
      claim.text
    ].join("|");
    const current = byKey.get(key);
    if (!current) {
      byKey.set(key, claim);
      continue;
    }
    byKey.set(key, {
      ...current,
      sourceRefs: uniqueStrings([...current.sourceRefs, ...claim.sourceRefs]),
      confidence: Math.max(current.confidence, claim.confidence),
      page: current.page || claim.page
    });
  }
  return [...byKey.values()];
}

function mergeCoverage(values = []) {
  const rank = { covered: 5, search_failed: 4, not_found: 3, not_mentioned: 2, not_applicable: 1 };
  const byDomain = new Map();
  for (const value of values) {
    const coverage = normalizeCoverage(value);
    if (!coverage.domain) continue;
    const current = byDomain.get(coverage.domain);
    if (!current) {
      byDomain.set(coverage.domain, coverage);
      continue;
    }
    const preferred = rank[coverage.status] > rank[current.status] ? coverage : current;
    byDomain.set(coverage.domain, {
      ...preferred,
      attemptedQueries: uniqueStrings([...current.attemptedQueries, ...coverage.attemptedQueries]),
      sourceRefs: uniqueStrings([...current.sourceRefs, ...coverage.sourceRefs])
    });
  }
  return [...byDomain.values()];
}

function sourceStrength(source = {}) {
  return (
    (source.bodyAvailable ? 4 : 0)
    + (source.entityDecision === "accepted" ? 3 : 0)
    + (source.authoritativeFor?.length ? 2 : 0)
  );
}

function valueKey(value) {
  return value === null || value === undefined ? "" : JSON.stringify(value);
}

function uniqueStrings(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values])
    .map((item) => String(item || "").trim())
    .filter(Boolean))];
}

module.exports = {
  createMeetingSumEvidenceService,
  dedupeClaims,
  dedupeSources,
  mergeCoverage
};
