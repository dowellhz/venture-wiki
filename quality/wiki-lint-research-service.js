"use strict";
const { createWikiLintResearchCheckpoint } = require("./wiki-lint-research-checkpoint.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { Result } = require("../shared/result.js");

function createWikiLintResearchService({
  crawlerService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  maxQueries = 3,
  maxPages = 5,
  maxTextLength = 4000
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function researchPlan(plan = {}, context = {}) {
    context.signal?.throwIfAborted();
    if (context.modelCallBudget && (typeof context.checkpoint !== "function" || !context.radarBusinessTaskId)) {
      throw new Error("预算内补检索需要持久化 checkpoint 与稳定业务身份");
    }
    if (!plan?.findingId) return researchFailure("findingId is required", "WIKI_LINT_FINDING_ID_REQUIRED", plan, now, false);
    if (plan.strategy === "manual_review" || plan.strategy === "none") {
      return { ok: true, skipped: true, reason: plan.reason || "manual-review", bundle: emptyBundle(plan, now) };
    }
    if (!["existing_sources", "web_research"].includes(plan.strategy)) {
      return researchFailure(
        `unsupported research strategy: ${plan.strategy || ""}`,
        "WIKI_LINT_RESEARCH_STRATEGY_UNSUPPORTED",
        plan,
        now,
        false
      );
    }
    plan = structuredClone(plan);
    const inputContext = { ...context, entry: structuredClone(context.entry || {}), sources: structuredClone(context.sources || []) };
    const queryItems = plan.strategy === "web_research" ? normalizePlanQueries(plan, maxQueries) : [];
    const checkpoint = createWikiLintResearchCheckpoint({ context: inputContext, plan, queries: queryItems,
      limits: { maxQueries, maxPages, maxTextLength }, now });
    const restored = checkpoint?.restore();
    if (restored) return restored;
    async function finish(result) {
      await checkpoint?.save(result);
      if (checkpoint) context.checkpointData = inputContext.checkpointData;
      context.signal?.throwIfAborted();
      return result;
    }
    if (plan.strategy === "existing_sources") {
      const bundle = buildExistingSourceBundle(plan, inputContext, { now, maxPages, maxTextLength });
      return finish(bundle.sources.length ? { ok: true, bundle } : Result.fail("no-research-sources", {
        code: "WIKI_LINT_RESEARCH_SOURCES_EMPTY",
        retryable: true,
        bundle: { ...bundle, status: "failed" }
      }));
    }
    if (!crawlerService?.fetchCompanyInfoByQueries) {
      return researchFailure(
        "crawlerService.fetchCompanyInfoByQueries is not configured",
        "WIKI_LINT_RESEARCH_CRAWLER_UNAVAILABLE",
        plan,
        now,
        true
      );
    }
    if (!queryItems.length) {
      return researchFailure("no research queries", "WIKI_LINT_RESEARCH_QUERIES_EMPTY", plan, now, false);
    }
    try {
      const fetched = await crawlerService.fetchCompanyInfoByQueries(plan.title || plan.targetId || "Wiki lint", queryItems, {
        ...inputContext,
        queryLimit: queryItems.length,
        maxCandidatePages: normalizePositiveInt(maxPages, 5)
      });
      const bundle = buildWebResearchBundle(plan, queryItems, fetched, { now, maxPages, maxTextLength });
      const completed = await finish(bundle.sources.length ? { ok: true, bundle } : Result.fail("no-research-sources", {
        code: "WIKI_LINT_RESEARCH_SOURCES_EMPTY",
        retryable: true,
        bundle: { ...bundle, status: "failed" }
      }));
      await audit.record("wiki.lint.research", {
        actor: context.actor || "wiki.lint",
        findingId: plan.findingId,
        strategy: plan.strategy,
        queries: queryItems.map((item) => item.query),
        pages: bundle.sources.length,
        urls: bundle.urls.slice(0, 10)
      });
      if (!bundle.sources.length) {
        await audit.record("wiki.lint.research.failure", {
          actor: context.actor || "wiki.lint",
          findingId: plan.findingId,
          strategy: plan.strategy,
          reason: "no-research-sources",
          queries: queryItems.map((item) => item.query),
          urls: bundle.urls.slice(0, 10)
        });
        return completed;
      }
      return completed;
    } catch (error) {
      if (context.modelCallBudget || context.signal?.aborted || error?.name === "AbortError") throw error;
      await audit.record("wiki.lint.research.failure", {
        actor: context.actor || "wiki.lint",
        findingId: plan.findingId,
        strategy: plan.strategy,
        reason: error.message || String(error)
      });
      return Result.fail(error, {
        code: "WIKI_LINT_RESEARCH_FAILED",
        retryable: true,
        bundle: emptyBundle(plan, now)
      });
    }
  }

  return { researchPlan };
}

function researchFailure(error, code, plan, now, retryable) {
  return Result.fail(error, { code, retryable, bundle: emptyBundle(plan, now) });
}

function buildExistingSourceBundle(plan = {}, context = {}, options = {}) {
  const entry = context.entry || {};
  const sourceIds = new Set(entry.sourceIds || []);
  const sources = (context.sources || [])
    .filter((source) => sourceIds.has(source.id))
    .map((source) => normalizeResearchSource(source, { kind: "existing_source", query: "", maxTextLength: options.maxTextLength }))
    .filter((source) => source.text)
    .slice(0, normalizePositiveInt(options.maxPages, 5));
  return {
    ...emptyBundle(plan, options.now),
    status: "succeeded",
    sources,
    urls: Array.from(new Set(sources.map((source) => source.url).filter(Boolean))),
    text: formatBundleText(sources)
  };
}

function buildWebResearchBundle(plan = {}, queryItems = [], fetched = {}, options = {}) {
  const sources = (fetched.pages || [])
    .map((page) => normalizeResearchSource(page, { kind: "web_research", maxTextLength: options.maxTextLength }))
    .filter((source) => source.text)
    .filter((source) => isRelevantResearchSource(plan, source))
    .slice(0, normalizePositiveInt(options.maxPages, 5));
  return {
    ...emptyBundle(plan, options.now),
    status: "succeeded",
    queries: queryItems,
    sources,
    urls: Array.from(new Set([...(fetched.urls || []), ...sources.map((source) => source.url)].filter(Boolean))),
    text: formatBundleText(sources)
  };
}

function isRelevantResearchSource(plan = {}, source = {}) {
  const title = String(plan.title || "").replace(/\s+/g, "").trim();
  if (!title) return true;
  const haystack = [
    source.title,
    source.url,
    source.query,
    source.text
  ].map((value) => String(value || "").replace(/\s+/g, "")).join("\n");
  if (!haystack.includes(title)) return false;
  if (plan.category !== "thin_ceo_profile") return true;
  return /(CEO|首席执行官|创始人|联合创始人|创始团队|董事长|总经理|法定代表人|高管|管理团队|负责人|履历|教育|毕业|曾任|任职)/i.test(haystack);
}

function emptyBundle(plan = {}, now = () => new Date().toISOString()) {
  return {
    findingId: String(plan.findingId || "").trim(),
    targetType: String(plan.targetType || "").trim(),
    targetId: String(plan.targetId || "").trim(),
    category: String(plan.category || "").trim(),
    title: String(plan.title || "").trim(),
    strategy: String(plan.strategy || "").trim(),
    status: "skipped",
    researchedAt: now(),
    queries: [],
    sources: [],
    urls: [],
    text: ""
  };
}

function normalizePlanQueries(plan = {}, limit = 3) {
  return (plan.queries || [])
    .map((item, index) => ({
      key: `lint_${plan.category || "research"}_${index + 1}`,
      section: (plan.targetFields || [])[index] || plan.category || "",
      query: String(item?.query || item || "").trim()
    }))
    .filter((item) => item.query)
    .slice(0, normalizePositiveInt(limit, 3));
}

function normalizeResearchSource(source = {}, options = {}) {
  const text = [
    source.text,
    source.rawText,
    source.rawMarkdown,
    source.parsedText,
    source.summary,
    source.searchSummary,
    source.searchSnippet
  ].map((value) => String(value || "").trim()).find(Boolean) || "";
  return {
    sourceId: String(source.sourceId || source.id || "").trim(),
    title: String(source.title || source.url || "").trim(),
    url: String(source.url || source.path || source.originalPath || "").trim(),
    query: String(source.query || options.query || "").trim(),
    kind: options.kind || "web_research",
    fetchedAt: source.crawledAt || source.fetchedAt || "",
    text: clipText(text, normalizePositiveInt(options.maxTextLength, 4000))
  };
}

function formatBundleText(sources = []) {
  return (sources || []).map((source, index) => [
    `来源${index + 1}: ${source.title || source.url || source.sourceId || "资料"}`,
    source.url ? `URL: ${source.url}` : "",
    source.query ? `检索词: ${source.query}` : "",
    source.text
  ].filter(Boolean).join("\n")).join("\n\n");
}

function clipText(text, maxLength) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

function normalizePositiveInt(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

module.exports = {
  createWikiLintResearchService,
  buildExistingSourceBundle,
  buildWebResearchBundle,
  isRelevantResearchSource,
  normalizePlanQueries,
  normalizeResearchSource
};
