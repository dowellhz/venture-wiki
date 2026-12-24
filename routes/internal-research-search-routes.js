const { isDirectLoopbackRequest } = require("../shared/http-request-origin.js");
const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const {
  createInternalWikiUrlMatcher,
  isRejectedResearchSearchPage,
  sanitizeResearchSearchText
} = require("../qa/internal-research-search-service.js");
function createInternalResearchSearchRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  crawlerService,
  searchResearch = null,
  internalApiToken = "",
  internalResearchSearchProxyUrl = resolveInternalResearchSearchProxyUrl()
} = {}) {
  const limiter = createAsyncLimiter({
    maxActive: readPositiveInt(getRuntimeEnvValue("INTERNAL_RESEARCH_SEARCH_CONCURRENCY"), 2),
    maxQueued: readPositiveInt(getRuntimeEnvValue("INTERNAL_RESEARCH_SEARCH_MAX_QUEUED"), 6)
  });
  const rawTextMaxChars = readPositiveInt(getRuntimeEnvValue("INTERNAL_RESEARCH_SEARCH_RAW_TEXT_MAX_CHARS"), 6000);
  const summaryMaxChars = readPositiveInt(getRuntimeEnvValue("INTERNAL_RESEARCH_SEARCH_SUMMARY_MAX_CHARS"), 1600);
  const isInternalUrl = createInternalWikiUrlMatcher();

  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/internal/research-search") {
      logApi(req.method, url.pathname);
      if (!isInternalRequest(req, internalApiToken)) return json(res, { ok: false, error: "forbidden" }, 403);
      const payload = await readBodyJson(req);
      if (internalResearchSearchProxyUrl) {
        const proxied = await proxyInternalResearchSearch(internalResearchSearchProxyUrl, payload, internalApiToken);
        return json(res, proxied.body, proxied.status);
      }
      const executeSearch = typeof searchResearch === "function"
        ? searchResearch
        : (crawlerService?.fetchConfiguredSearchInfo
            ? ({ subject: searchSubject, queries: searchQueries, context }) => (
                crawlerService.fetchConfiguredSearchInfo(searchSubject, searchQueries, context)
              )
            : null);
      if (!executeSearch) return json(res, { ok: false, error: "内部搜索服务未启用" }, 503);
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
        result = await limiter.run(searchKey, () => executeSearch({
          subject,
          queries,
          context: {
            maxConcurrentQueries: 2,
            queryLimit: queries.length,
            minParsedTextLength: Number(payload.minParsedTextLength || 200)
          }
        }));
      } catch (error) {
        if (error?.statusCode === 429) {
          return json(res, {
            ok: false,
            error: error.message,
            status: limiter.getStatus()
          }, 429);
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
      return json(res, {
        ok: true,
        subject,
        queries,
        urls,
        pages,
        providers: result.providers || []
      });
    }
    return false;
  }

  return { handle };
}

function resolveInternalResearchSearchProxyUrl() {
  if (String(getRuntimeEnvValue("INDUSTRY_RESEARCH_SEARCH_PROXY_ENABLED") || "1") === "0") return "";
  const explicit = String(getRuntimeEnvValue("INDUSTRY_RESEARCH_SEARCH_URL") || "").trim();
  if (explicit) return explicit;
  const port = readPositiveInt(getRuntimeEnvValue("INDUSTRY_RESEARCH_SEARCH_PORT"), 1235);
  return `http://127.0.0.1:${port}/api/internal/research-search`;
}

async function proxyInternalResearchSearch(proxyUrl, payload, internalApiToken) {
  const url = String(proxyUrl || "").trim();
  if (!url) return null;
  const timeoutMs = readPositiveInt(getRuntimeEnvValue("INDUSTRY_RESEARCH_SEARCH_PROXY_TIMEOUT_MS"), 120000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-internal-worker-token": String(internalApiToken || "")
      },
      body: JSON.stringify(payload || {})
    });
    const text = await response.text();
    let body = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      body = { ok: false, error: text.slice(0, 500) || "行业研究搜索 worker 返回非 JSON 响应" };
    }
    return { status: response.status, body };
  } catch (error) {
    if (error?.name !== "AbortError") {
      return {
        status: 503,
        body: {
          ok: false,
          error: "行业研究搜索 worker 暂不可用，请稍后重试。"
        }
      };
    }
    return {
      status: 504,
      body: {
        ok: false,
        error: "行业研究搜索 worker 超时，请稍后重试。"
      }
    };
  } finally {
    clearTimeout(timer);
  }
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

function isInternalRequest(req, internalApiToken) {
  if (isInternalWorkerRequest(req, internalApiToken)) return true;
  return isDirectLoopbackRequest(req);
}

function isInternalWorkerRequest(req, internalApiToken) {
  const expected = String(internalApiToken || "").trim();
  if (!expected) return false;
  const actual = String(req?.headers?.["x-internal-worker-token"] || "").trim();
  return actual && actual === expected;
}

function readPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

module.exports = {
  createInternalResearchSearchRoutes,
  resolveInternalResearchSearchProxyUrl
};
