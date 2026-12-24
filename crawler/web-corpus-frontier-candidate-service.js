"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { canonicalizeSearchResultUrl } = require("../shared/search-result-url.js");

function createWebCorpusFrontierCandidateService({
  validatePublicUrl,
  persistCandidates,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  maxCandidates = 20,
  maxPerHost = 2,
  maxAttempts = 3
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function recordSearchCandidates({ pages = [], query = "", intent = "", context = {} } = {}) {
    if (typeof persistCandidates !== "function") return Result.ok({ status: "skipped", reason: "store_unavailable" });
    const eligible = [];
    const hostCounts = new Map();
    for (const [index, page] of (Array.isArray(pages) ? pages : []).entries()) {
      if (eligible.length >= maxCandidates) break;
      const canonicalUrl = canonicalizeSearchResultUrl(page?.url);
      if (!canonicalUrl || String(page.rawText || page.rawMarkdown || "").trim()) continue;
      if (page.relevance?.relevant === false && Number(page.relevance.confidence || 0) >= 0.9) continue;
      const validation = typeof validatePublicUrl === "function"
        ? await validatePublicUrl(canonicalUrl)
        : Result.ok({ url: canonicalUrl });
      if (!validation?.ok) continue;
      const host = new URL(validation.url || canonicalUrl).hostname.toLowerCase();
      const count = hostCounts.get(host) || 0;
      if (count >= maxPerHost) continue;
      hostCounts.set(host, count + 1);
      eligible.push({
        canonicalUrl,
        url: page.url || canonicalUrl,
        title: page.title || "",
        query: page.query || query || "",
        intent: page.intent || intent || "",
        rank: Math.max(1, Number(page.rank || index + 1)),
        priority: scoreFrontierCandidate(page, index),
        originTask: context.jobId || context.taskId || context.origin || "crawler-search",
        maxAttempts,
        discoveredAt: now()
      });
    }
    if (!eligible.length) return Result.ok({ status: "skipped", reason: "no_eligible_candidates", recorded: 0 });
    try {
      const saved = await persistCandidates(eligible);
      await audit.record("crawler.web_corpus_frontier.discovered", {
        actor: context.actor || "Crawler",
        originTask: context.jobId || context.taskId || context.origin || "crawler-search",
        query,
        intent,
        candidates: eligible.length,
        recorded: Array.isArray(saved) ? saved.length : eligible.length
      });
      return Result.ok({ status: "recorded", recorded: Array.isArray(saved) ? saved.length : eligible.length });
    } catch (error) {
      await audit.record("crawler.web_corpus_frontier.record_failed", {
        actor: context.actor || "Crawler",
        query,
        intent,
        candidates: eligible.length,
        reason: error?.message || String(error),
        candidatesRetainedInSearchResult: true
      });
      return Result.fail(error, { status: "persistence_failed", candidatesRetainedInSearchResult: true });
    }
  }

  return { recordSearchCandidates };
}

function scoreFrontierCandidate(page = {}, index = 0) {
  const rank = Math.max(1, Number(page.rank || index + 1));
  let score = Math.max(10, 110 - rank * 10);
  if (String(page.title || "").trim()) score += 5;
  if (String(page.searchSummary || page.searchSnippet || "").trim().length >= 80) score += 10;
  if (/官网|official|融资|财务|创始|CEO|产品|风险/i.test([page.intent, page.section, page.title].join(" "))) score += 10;
  return Math.min(150, score);
}

module.exports = {
  createWebCorpusFrontierCandidateService,
  scoreFrontierCandidate
};
