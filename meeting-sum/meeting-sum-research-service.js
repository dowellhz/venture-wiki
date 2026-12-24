"use strict";

const { Result } = require("../shared/result.js");
const { buildStableId, normalizeCoverage, normalizeSource } = require("./meeting-sum-contract.js");

const MAX_PAGES = 36;
const MAX_PAGE_TEXT = 12000;

function createMeetingSumResearchService({
  searchProvider,
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return typeof searchProvider?.collect === "function";
  }

  async function research({ identity = {}, plan = {}, signal } = {}) {
    if (!isEnabled()) return Result.fail("meeting-sum internet research is unavailable");
    const queries = Array.isArray(plan.queries) ? plan.queries : [];
    if (!queries.length) {
      return Result.ok({
        pages: [],
        sources: [],
        coverage: [],
        attempts: []
      });
    }
    try {
      const result = await searchProvider.collect({
        subject: plan.subject || identity.canonicalName,
        queries,
        signal
      });
      if (result?.ok === false) return Result.fail(result.error || "meeting-sum internet research failed", {
        attempts: result.attempts || []
      });
      const pages = normalizeResearchPages(result?.pages, now);
      return Result.ok({
        pages,
        sources: pages.map(pageToSource),
        coverage: buildCoverage(queries, pages, result?.failures),
        attempts: result?.attempts || [],
        failures: result?.failures || []
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { isEnabled, research };
}

function normalizeResearchPages(values, now = () => new Date().toISOString()) {
  const byUrl = new Map();
  for (const value of Array.isArray(values) ? values : []) {
    const url = clean(value?.url);
    if (!url || byUrl.has(url)) continue;
    const text = cleanMultiline(
      value.rawText
      || value.rawMarkdown
      || value.markdown
      || value.text
    ).slice(0, MAX_PAGE_TEXT);
    const bodyAvailable = meaningfulLength(text) >= 160;
    const id = buildStableId("meeting_sum_web_source", [url]);
    byUrl.set(url, {
      id,
      sourceType: "web",
      title: clean(value.title),
      url,
      publisher: clean(value.publisher || value.sourceName),
      publishedAt: normalizeDate(value.publishedAt),
      retrievedAt: now(),
      bodyAvailable,
      entityDecision: "unknown",
      text,
      searchSummary: clean(value.searchSummary || value.searchSnippet),
      matchedQueryKeys: uniqueStrings(value.matchedQueryKeys || value.queryKeys || value.queryKey)
    });
    if (byUrl.size >= MAX_PAGES) break;
  }
  return [...byUrl.values()];
}

function pageToSource(page = {}) {
  return normalizeSource(page);
}

function buildCoverage(queries = [], pages = [], failures = []) {
  const failedKeys = new Set((Array.isArray(failures) ? failures : [])
    .flatMap((failure) => [failure?.key, failure?.queryKey])
    .map(clean)
    .filter(Boolean));
  const pagesBySection = new Map();
  for (const page of pages) {
    if (!page.bodyAvailable) continue;
    for (const key of page.matchedQueryKeys || []) {
      const section = queries.find((query) => query.key === key)?.section;
      if (!section) continue;
      const current = pagesBySection.get(section) || [];
      current.push(page.id);
      pagesBySection.set(section, current);
    }
  }
  const bySection = new Map();
  for (const query of queries) {
    const section = clean(query.section);
    if (!section) continue;
    const current = bySection.get(section) || { queries: [], sourceRefs: [], failed: false };
    current.queries.push(query.query);
    current.sourceRefs.push(...(pagesBySection.get(section) || []));
    current.failed ||= failedKeys.has(query.key);
    bySection.set(section, current);
  }
  return [...bySection.entries()].map(([domain, state]) => normalizeCoverage({
    domain,
    status: state.sourceRefs.length ? "covered" : state.failed ? "search_failed" : "not_found",
    attemptedQueries: state.queries,
    sourceRefs: uniqueStrings(state.sourceRefs),
    reason: state.sourceRefs.length
      ? ""
      : state.failed
        ? "部分或全部定向检索失败。"
        : "已执行定向检索，但没有获得正文可用的相关来源。"
  }));
}

function meaningfulLength(value) {
  return String(value || "").replace(/\s+/g, "").length;
}

function normalizeDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function uniqueStrings(values = []) {
  const list = Array.isArray(values) ? values : [values];
  return [...new Set(list.map(clean).filter(Boolean))];
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function cleanMultiline(value) {
  return String(value || "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

module.exports = {
  MAX_PAGES,
  buildCoverage,
  createMeetingSumResearchService,
  normalizeResearchPages
};
