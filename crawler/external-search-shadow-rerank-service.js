"use strict";

const { canonicalizeSearchResultUrl } = require("../shared/search-result-url.js");
const { diversifyPagesByQuery } = require("./crawler-utils.js");

function createExternalSearchShadowRerankService({
  audit,
  rerankerService = null,
  enabled = true,
  timeoutMs = 5000,
  now = Date.now
} = {}) {
  async function observe({
    subject = "",
    queries = [],
    candidates = [],
    legacySelected = [],
    limit = legacySelected.length,
    context = {}
  } = {}) {
    if (!enabled || !rerankerService?.rerankWithTrace || rerankerService.isEnabled?.() === false) {
      return { status: "skipped" };
    }
    const usableCandidates = candidates.filter((item) => candidateText(item));
    if (usableCandidates.length <= 1) return { status: "skipped" };

    const startedAt = now();
    let items = usableCandidates;
    let trace;
    try {
      ({ items, trace } = await rerankerService.rerankWithTrace({
        query: buildRerankQuery(subject, queries),
        items: usableCandidates,
        textOf: candidateText,
        limit: usableCandidates.length,
        timeoutMs,
        signal: context.signal
      }));
    } catch (error) {
      trace = {
        status: "failed",
        cacheHits: 0,
        cacheMisses: usableCandidates.length,
        reason: error.message || String(error)
      };
    }
    const shadowSelected = trace.status === "failed"
      ? legacySelected
      : diversifyPagesByQuery(items, {
        scoreOf: (item) => Number(item.rerankScore || 0)
      }).slice(0, Math.max(1, limit || legacySelected.length || 1));
    const comparison = buildComparison(legacySelected, shadowSelected);
    const payload = {
      actor: "外部搜索影子重排",
      scope: String(context.externalSearchScope || "external_search"),
      subject: String(subject || "").slice(0, 200),
      status: trace.status,
      candidateCount: usableCandidates.length,
      selectedCount: legacySelected.length,
      overlapCount: comparison.overlapCount,
      overlapRate: comparison.overlapRate,
      changedPositions: comparison.changedPositions,
      legacySelectedUrls: comparison.legacyUrls,
      shadowSelectedUrls: comparison.shadowUrls,
      scoreSummary: summarizeScores(items),
      cacheHits: trace.cacheHits || 0,
      cacheMisses: trace.cacheMisses || 0,
      failureReason: trace.reason || "",
      elapsedMs: Math.max(0, now() - startedAt)
    };
    try {
      await audit?.record?.("crawler.external_search.shadow_rerank", payload);
    } catch {
      return { status: trace.status, comparison, auditRecorded: false };
    }
    return { status: trace.status, comparison, auditRecorded: true };
  }

  return { observe };
}

function buildRerankQuery(subject, queries = []) {
  const targets = queries.map((item) => {
    const fields = uniqueStrings(
      item?.intendedFields || item?.fields || item?.field || item?.section
    );
    return [
      fields.length ? `目标字段：${fields.join("、")}` : "",
      String(item?.query || item || "").trim()
    ].filter(Boolean).join("；");
  }).filter(Boolean);
  return [
    `研究主体：${String(subject || "").trim()}`,
    ...targets
  ].filter(Boolean).join("\n").slice(0, 3000);
}

function candidateText(page = {}) {
  return [
    page.title,
    page.url,
    page.searchSummary,
    page.searchSnippet,
    page.description,
    page.snippet
  ].map((value) => String(value || "").trim()).filter(Boolean).join("\n").slice(0, 2400);
}

function buildComparison(legacySelected = [], shadowSelected = []) {
  const legacyUrls = legacySelected.map(pageUrl).filter(Boolean);
  const shadowUrls = shadowSelected.map(pageUrl).filter(Boolean);
  const shadowSet = new Set(shadowUrls);
  const overlapCount = legacyUrls.filter((url) => shadowSet.has(url)).length;
  const denominator = Math.max(legacyUrls.length, shadowUrls.length, 1);
  const positions = Math.max(legacyUrls.length, shadowUrls.length);
  let changedPositions = 0;
  for (let index = 0; index < positions; index += 1) {
    if (legacyUrls[index] !== shadowUrls[index]) changedPositions += 1;
  }
  return {
    legacyUrls,
    shadowUrls,
    overlapCount,
    overlapRate: Number((overlapCount / denominator).toFixed(4)),
    changedPositions
  };
}

function summarizeScores(items = []) {
  const scores = items
    .map((item) => Number(item?.rerankScore))
    .filter(Number.isFinite);
  if (!scores.length) return { min: null, max: null, average: null };
  return {
    min: Number(Math.min(...scores).toFixed(6)),
    max: Number(Math.max(...scores).toFixed(6)),
    average: Number((scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(6))
  };
}

function pageUrl(page = {}) {
  return page.canonicalUrl || canonicalizeSearchResultUrl(page.url) || "";
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter(Boolean)
  ));
}

module.exports = {
  buildComparison,
  buildRerankQuery,
  candidateText,
  createExternalSearchShadowRerankService
};
