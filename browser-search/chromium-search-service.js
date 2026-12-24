"use strict";

const { Result } = require("../shared/result.js");
const { createAbortError } = require("../shared/retry-core.js");
const { supportsSearchRequest } = require("./search-engine-capability.js");
const { createSearchRequestBudget } = require("./search-request-budget.js");
const { buildSearchCacheKey } = require("./search-result-cache.js");
const { deduplicateSearchResults } = require("./result-pipeline/result-deduplicator.js");
const {
  createSearchResultPipeline,
  interleaveResultSets
} = require("./result-pipeline/search-result-pipeline.js");

class ChromiumSearchService {
  constructor({ engines = [], maxResults = 20, defaultLanguage = "zh-CN", defaultCategories = "general", defaultEngines = "", engineConfig = {}, requestTimeoutMs = 35000, partialResultGraceMs = 25, rankingMode = "interleave", engineWeights = {}, maxResultsPerHost = 0, resultPipeline = null, metrics = null, resultCache = null, inflightRegistry = null, createBudget = createSearchRequestBudget, now = () => Date.now() } = {}) {
    this.engines = new Map((engines || []).filter((engine) => engine?.name && engine?.search).map((engine) => [engine.name, engine]));
    this.maxResults = positiveInt(maxResults, 20);
    this.defaultLanguage = defaultLanguage;
    this.defaultCategories = defaultCategories;
    this.defaultEngines = defaultEngines;
    this.enabledEngines = new Set(this.engines.keys());
    this.requestTimeoutMs = positiveInt(requestTimeoutMs, 35000);
    this.partialResultGraceMs = nonNegativeInt(partialResultGraceMs, 25);
    this.createBudget = createBudget;
    this.resultPipeline = resultPipeline || createSearchResultPipeline({ rankingMode, engineWeights, maxResultsPerHost });
    this.metrics = metrics;
    this.resultCache = resultCache;
    this.inflightRegistry = inflightRegistry;
    this.cacheVersion = 0;
    this.now = now;
    this.applyEngineConfig(engineConfig);
  }

  updateConfig(config = {}) {
    if (config.maxResults) this.maxResults = positiveInt(config.maxResults, this.maxResults);
    if (config.defaultLanguage) this.defaultLanguage = config.defaultLanguage;
    if (config.defaultCategories) this.defaultCategories = config.defaultCategories;
    if (config.defaultEngines) this.defaultEngines = config.defaultEngines;
    if (config.requestTimeoutMs) this.requestTimeoutMs = positiveInt(config.requestTimeoutMs, this.requestTimeoutMs);
    this.applyEngineConfig(config.engineConfig);
    this.resultPipeline.updateConfig?.({ ...config, engineWeights: { ...(config.engineWeights || {}), ...engineWeightsFromConfig(config.engineConfig) } });
    this.cacheVersion += 1;
    this.resultCache?.clear?.();
  }

  status() {
    const selected = selectEngines(this.engines, this.defaultEngines, this.enabledEngines);
    return {
      availableEngines: Array.from(this.engines.keys()),
      defaultEngines: selected.map((engine) => engine.name),
      ranking: this.resultPipeline.status?.() || {},
      engines: Object.fromEntries(Array.from(this.engines.entries()).map(([name, engine]) => [name, engine.status?.() || {
        capabilities: engine.capabilities || null
      }]))
    };
  }

  applyEngineConfig(config) {
    if (!config || typeof config !== "object") return;
    this.enabledEngines = new Set(Array.from(this.engines.keys()).filter((name) => config[name]?.enabled !== false));
    const configuredDefaults = Array.from(this.engines.keys()).filter((name) => config[name]?.defaultEnabled === true && this.enabledEngines.has(name));
    if (configuredDefaults.length) this.defaultEngines = configuredDefaults.join(",");
  }

  stats() {
    return {
      ...(this.metrics?.snapshot?.() || { engines: {} }),
      cache: this.resultCache?.status?.() || null,
      inflight: this.inflightRegistry?.status?.() || null
    };
  }

  async search(input = {}) {
    const query = String(input.query || "").trim();
    if (!query) return Result.fail("query is required", { status: 400 });
    if (query.length > 500) return Result.fail("query is too long", { status: 400 });
    const cacheKey = buildSearchCacheKey({ ...input, query }, this.cacheVersion);
    const cached = this.resultCache?.get?.(cacheKey);
    if (cached) return cached;
    const operation = (signal) => this.searchUncached(query, { ...input, signal }).then((result) => {
      if (shouldCacheResult(result)) this.resultCache?.set?.(cacheKey, result, { empty: !result.payload?.results?.length });
      return result;
    });
    return this.inflightRegistry?.run
      ? this.inflightRegistry.run(cacheKey, operation, { signal: input.signal })
      : operation(input.signal);
  }

  async probeEngine(name, input = {}) {
    const engineName = String(name || "").trim().toLowerCase();
    const engine = this.engines.get(engineName);
    if (!engine?.probe || !this.enabledEngines.has(engineName)) return Result.fail("search engine is unavailable", { status: 404, engine: engineName });
    const budget = this.createBudget({ timeoutMs: this.requestTimeoutMs, parentSignal: input.signal });
    try {
      const value = await engine.probe({
        query: String(input.query || "OpenAI funding").trim(),
        language: input.language || this.defaultLanguage,
        category: "general",
        pageNo: 1,
        limit: 3,
        signal: budget.signal
      });
      return Result.ok({ engine: engineName, resultCount: value?.results?.length || 0, status: engine.status?.() || {} });
    } catch (error) {
      return Result.fail(error, { status: budget.expired ? 504 : 502, engine: engineName, engineStatus: engine.status?.() || {} });
    } finally {
      budget.dispose();
    }
  }

  async searchUncached(query, input) {
    const budget = this.createBudget({ timeoutMs: this.requestTimeoutMs, parentSignal: input.signal });
    try {
      return await this.executeSearch(query, { ...input, signal: budget.signal });
    } catch (error) {
      if (budget.expired) return Result.fail("search request timed out", { status: 504 });
      throw error;
    } finally {
      budget.dispose();
    }
  }

  async executeSearch(query, input) {
    const startedAt = this.now();
    const selectedEngines = selectEngines(this.engines, input.engines || this.defaultEngines, this.enabledEngines);
    if (!selectedEngines.length) return Result.fail("no search engine is enabled", { status: 503 });
    const categories = normalizeCategories(input.categories || this.defaultCategories);
    const pageNo = positiveInt(input.pageNo, 1);
    const timeRange = normalizeTimeRange(input.timeRange);
    const safeSearch = normalizeSafeSearch(input.safeSearch);
    const tasks = selectedEngines.flatMap((engine) => categories
      .map((category) => ({ engine, category, pageNo, timeRange, safeSearch }))
      .filter((task) => supportsSearchRequest(engine, task)));
    if (!tasks.length) return Result.fail("no search engine supports the requested categories", { status: 400 });
    const { settled, cancelled } = await settleSearchTasks(tasks, ({ engine, category }, signal) => (
      this.measureEngine(engine.name, () => engine.search({
        query,
        language: input.language || this.defaultLanguage,
        category,
        pageNo,
        timeRange,
        safeSearch,
        limit: Math.min(positiveInt(input.limit, 10), this.maxResults),
        signal
      }))
    ), {
      signal: input.signal,
      partialResultGraceMs: this.partialResultGraceMs
    });
    const resultSets = [];
    const suggestions = [];
    const failures = [];
    settled.forEach((item, index) => {
      const task = tasks[index];
      if (item.status === "fulfilled") {
        resultSets.push(item.value?.results || []);
        suggestions.push(...(item.value?.suggestions || []));
      } else {
        failures.push([
          task.engine.name,
          task.category,
          item.reason?.name === "AbortError" ? "request deadline exceeded" : item.reason?.message || String(item.reason)
        ]);
      }
    });
    const processedResults = this.resultPipeline.process(resultSets);
    const normalizedResults = processedResults.slice(0, Math.min(positiveInt(input.limit, 10), this.maxResults));
    this.metrics?.recordAggregation?.(processedResults, normalizedResults);
    if (!normalizedResults.length && input.signal?.aborted) {
      const error = new Error("The operation was aborted");
      error.name = "AbortError";
      throw error;
    }
    if (!normalizedResults.length && failures.length === tasks.length) {
      return Result.fail("all search engines failed", { status: 502, failures });
    }
    return Result.ok({
      status: 200,
      payload: {
        query,
        number_of_results: normalizedResults.length,
        results: normalizedResults,
        answers: [],
        corrections: [],
        infoboxes: [],
        suggestions: Array.from(new Set(suggestions)).slice(0, 10),
        unresponsive_engines: failures,
        cancelled_engines: cancelled.map((index) => [
          tasks[index].engine.name,
          tasks[index].category,
          "cancelled after another engine returned usable results"
        ]),
        search_time_ms: Math.max(0, this.now() - startedAt)
      }
    });
  }

  measureEngine(name, operation) {
    return this.metrics?.measure ? this.metrics.measure(name, operation) : operation();
  }
}

function shouldCacheResult(result) {
  if (!result?.ok) return false;
  const results = result.payload?.results || [];
  const failures = result.payload?.unresponsive_engines || [];
  if (!results.length && failures.length) return false;
  return !failures.some((failure) => /captcha|429|rate.?limit|access denied|forbidden|queue.+full/i.test(String(failure?.[2] || "")));
}

function settleSearchTasks(tasks, execute, {
  signal = null,
  partialResultGraceMs = 25,
  schedule = setTimeout,
  cancel = clearTimeout
} = {}) {
  if (!tasks.length) return Promise.resolve({ settled: [], cancelled: [] });
  const controller = new AbortController();
  const settled = new Array(tasks.length);
  let remaining = tasks.length;
  let finishTimer = null;
  let finished = false;
  let detachParentAbort = () => {};

  return new Promise((resolve) => {
    const finish = () => {
      if (finished) return;
      finished = true;
      if (finishTimer) cancel(finishTimer);
      const cancelled = Array.from(
        { length: settled.length },
        (_item, index) => settled[index] ? null : index
      ).filter((index) => index !== null);
      controller.abort();
      detachParentAbort();
      resolve({ settled, cancelled });
    };
    const schedulePartialSuccess = () => {
      if (finished || finishTimer) return;
      if (remaining === 0 || partialResultGraceMs === 0) return finish();
      finishTimer = schedule(finish, partialResultGraceMs);
    };
    detachParentAbort = forwardAbort(signal, controller, finish);
    if (finished) return;
    tasks.forEach((task, index) => {
      let operation;
      try {
        if (controller.signal.aborted) throw createAbortError();
        operation = execute(task, controller.signal);
      } catch (reason) {
        operation = Promise.reject(reason);
      }
      Promise.resolve(operation).then(
        (value) => {
          if (finished) return;
          settled[index] = { status: "fulfilled", value };
          remaining -= 1;
          if (Array.isArray(value?.results) && value.results.length > 0) schedulePartialSuccess();
          else if (remaining === 0) finish();
        },
        (reason) => {
          if (finished) return;
          settled[index] = { status: "rejected", reason };
          remaining -= 1;
          if (remaining === 0) finish();
        }
      );
    });
  });
}

function forwardAbort(signal, controller, onAbort = () => {}) {
  if (!signal?.addEventListener) return () => {};
  const abort = () => {
    controller.abort();
    onAbort();
  };
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  return () => signal.removeEventListener?.("abort", abort);
}

function createChromiumSearchService(options = {}) {
  return new ChromiumSearchService(options);
}

function selectEngines(engines, requested, enabled = new Set(engines.keys())) {
  const names = splitList(requested);
  if (!names.length) return Array.from(engines.entries()).filter(([name]) => enabled.has(name)).map(([, engine]) => engine);
  return names.filter((name) => enabled.has(name)).map((name) => engines.get(name)).filter(Boolean);
}

function engineWeightsFromConfig(config = {}) {
  if (!config || typeof config !== "object") return {};
  return Object.fromEntries(Object.entries(config).filter(([, value]) => Number(value?.weight) > 0).map(([name, value]) => [name, Number(value.weight)]));
}

function normalizeCategories(value) {
  const supported = new Set(["general", "news"]);
  const categories = splitList(value).filter((category) => supported.has(category));
  return categories.length ? categories : ["general"];
}

function splitList(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(",");
  return Array.from(new Set(values.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean)));
}

function supportsCategory(engine, category) {
  return supportsSearchRequest(engine, { category });
}

function normalizeTimeRange(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return ["day", "week", "month", "year"].includes(normalized) ? normalized : "";
}

function normalizeSafeSearch(value) {
  if (value === undefined || value === null || value === "") return "";
  const parsed = Math.floor(Number(value));
  return [0, 1, 2].includes(parsed) ? parsed : "";
}

function dedupeResults(results = []) {
  return deduplicateSearchResults(results);
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

module.exports = {
  ChromiumSearchService,
  createChromiumSearchService,
  dedupeResults,
  interleaveResultSets,
  normalizeCategories,
  normalizeSafeSearch,
  normalizeTimeRange,
  settleSearchTasks,
  shouldCacheResult,
  supportsCategory
};
