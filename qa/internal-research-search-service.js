const { Result } = require("../shared/result.js");
const { getWikiPublicHostname, matchesHostname } = require("../shared/http-request-origin.js");
const { isAbortError, signalWithTimeout } = require("../storage/jobs/job-abort.js");
function createInternalResearchSearchService({
  readRuntimeEnv = () => undefined,
  crawlerService = null,
  rawTextMaxChars = readPositiveInt(readRuntimeEnv("INTERNAL_RESEARCH_SEARCH_RAW_TEXT_MAX_CHARS"), 6000),
  summaryMaxChars = readPositiveInt(readRuntimeEnv("INTERNAL_RESEARCH_SEARCH_SUMMARY_MAX_CHARS"), 1600),
  maxActive = readPositiveInt(readRuntimeEnv("INTERNAL_RESEARCH_SEARCH_CONCURRENCY"), 2),
  maxQueued = readNonNegativeInt(readRuntimeEnv("INTERNAL_RESEARCH_SEARCH_MAX_QUEUED"), 6),
  taskTimeoutMs = readPositiveInt(readRuntimeEnv("INTERNAL_RESEARCH_SEARCH_TASK_TIMEOUT_MS"), 105000),
  createTimeoutSignal = signalWithTimeout,
  isInternalUrl = createInternalWikiUrlMatcher({ additionalHosts: readRuntimeEnv("WIKI_INTERNAL_SEARCH_HOSTS") })
} = {}) {
  const limiter = createAsyncLimiter({ maxActive, maxQueued });

  async function search(payload = {}) {
    if (!crawlerService?.fetchConfiguredSearchInfo) {
      return Result.fail("内部搜索服务未启用", { status: limiter.getStatus() });
    }
    const subject = String(payload.subject || payload.query || "Deep Research").trim();
    const rawQueries = Array.isArray(payload.queries) ? payload.queries : [payload.query || subject];
    const queries = rawQueries
      .map((item, index) => ({
        key: String(item?.key || item?.section || `research-${index + 1}`).trim(),
        section: String(item?.section || item?.key || "").trim(),
        query: String(item?.query || item || "").trim()
      }))
      .filter((item) => item.query)
      .slice(0, Math.max(1, Math.min(Number(payload.maxQueries || 5), 8)));
    const searchKey = buildInternalResearchSearchKey(subject, queries, payload);
    let result;
    try {
      result = await limiter.run(searchKey, async () => {
        const request = createTimeoutSignal(null, taskTimeoutMs);
        try {
          return await crawlerService.fetchConfiguredSearchInfo(subject, queries, {
            maxConcurrentQueries: 2,
            queryLimit: queries.length,
            minParsedTextLength: Number(payload.minParsedTextLength || 200),
            signal: request.signal
          });
        } finally {
          request.clear();
        }
      });
    } catch (error) {
      if (error?.statusCode === 429) {
        return Result.fail(error.message, { status: limiter.getStatus(), httpStatus: 429 });
      }
      if (isAbortError(error)) {
        return Result.fail("行业研究搜索任务超时，请稍后重试。", { status: limiter.getStatus(), httpStatus: 504 });
      }
      throw error;
    }
    const pages = (result.pages || [])
      .filter((page) => !isRejectedResearchSearchPage(page, isInternalUrl))
      .slice(0, 20)
      .map((page) => ({
        url: page.url || "",
        title: sanitizeResearchSearchText(page.title || "", 500),
        query: page.query || "",
        section: page.section || "",
        intent: page.intent || "",
        rawText: sanitizeResearchSearchText(page.rawText || "", rawTextMaxChars),
        searchSummary: sanitizeResearchSearchText(page.searchSummary || page.searchSnippet || "", summaryMaxChars)
      }))
      .filter((page) => page.rawText || page.searchSummary || page.title);
    const pageUrls = new Set(pages.map((page) => page.url).filter(Boolean));
    const urls = (result.urls || []).filter((url) => pageUrls.has(url));
    return {
      ok: true,
      subject,
      queries,
      urls,
      pages,
      providers: result.providers || [],
      status: limiter.getStatus()
    };
  }

  return { search, getStatus: limiter.getStatus };
}

function buildInternalResearchSearchKey(subject, queries = [], payload = {}) {
  return JSON.stringify({
    subject: String(subject || "").trim(),
    minParsedTextLength: Number(payload.minParsedTextLength || 200),
    queries: (queries || []).map((item) => ({
      key: item.key || "",
      section: item.section || "",
      query: item.query || ""
    }))
  });
}

function createAsyncLimiter({ maxActive = 1, maxQueued = 2 } = {}) {
  const activeLimit = Math.max(1, Number(maxActive) || 1);
  const queuedLimit = Math.max(0, Number(maxQueued) || 0);
  const queue = [];
  const promisesByKey = new Map();
  let active = 0;

  function run(key, task) {
    const normalizedKey = String(key || "");
    if (normalizedKey && promisesByKey.has(normalizedKey)) return promisesByKey.get(normalizedKey);
    if (active >= activeLimit && queue.length >= queuedLimit) {
      const error = new Error("内部搜索队列已满，请稍后再试。");
      error.statusCode = 429;
      throw error;
    }
    const promise = new Promise((resolve, reject) => {
      queue.push({ task, resolve, reject });
      drain();
    }).finally(() => {
      if (normalizedKey) promisesByKey.delete(normalizedKey);
    });
    if (normalizedKey) promisesByKey.set(normalizedKey, promise);
    return promise;
  }

  function drain() {
    while (active < activeLimit && queue.length) {
      const item = queue.shift();
      active += 1;
      Promise.resolve()
        .then(item.task)
        .then(item.resolve, item.reject)
        .finally(() => {
          active -= 1;
          drain();
        });
    }
  }

  function getStatus() {
    return { active, queued: queue.length, maxActive: activeLimit, maxQueued: queuedLimit };
  }

  return { run, getStatus };
}

function isRejectedResearchSearchPage(page, isInternalUrl) {
  const url = String(page.url || "").trim();
  const text = [page.title, page.rawText, page.rawMarkdown, page.searchSummary, page.searchSnippet]
    .map((item) => String(item || ""))
    .join("\n");
  if (isInternalUrl(url)) return true;
  return isHtmlErrorText(text);
}

function createInternalWikiUrlMatcher({
  publicHostname = getWikiPublicHostname(),
  additionalHosts = ""
} = {}) {
  const aliases = new Set(additionalHosts.toLowerCase().split(",").map((host) => host.trim()).filter(Boolean));
  return (value) => {
    if (!URL.canParse(value)) return false;
    const { hostname } = new URL(value);
    return matchesHostname(hostname, publicHostname) || aliases.has(hostname);
  };
}

function isHtmlErrorText(value) {
  const text = String(value || "");
  if (!text.trim()) return false;
  return /<!doctype\s+html|<html[\s>]/i.test(text)
    && /502|bad gateway|cloudflare|cf-error|error code/i.test(text);
}

function sanitizeResearchSearchText(value, maxLength) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (isHtmlErrorText(text)) return "";
  return text.slice(0, maxLength);
}

function readPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function readNonNegativeInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

module.exports = {
  createInternalResearchSearchService,
  buildInternalResearchSearchKey,
  createAsyncLimiter,
  isRejectedResearchSearchPage,
  createInternalWikiUrlMatcher,
  sanitizeResearchSearchText
};
