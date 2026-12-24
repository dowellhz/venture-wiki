const { STARTUP_SITE_SEARCHES } = require("./startup-sites.js");
const { decodeHtml, extractSearchResultUrls, isUsefulPublicUrl } = require("./url-utils.js");
const {
  dedupePagesByUrl,
  normalizeUrlDedupKey
} = require("./crawler-utils.js");

function createStartupSiteSearchService({
  audit,
  defaultSearchTimeoutMs,
  isAbortError,
  maxCandidatePages,
  searchResultLimit,
  signalWithTimeout,
  startupSiteSearchQueryLimit,
  throwIfAborted,
  buildCompanyNameVariants,
  searchHintMatchesCompany,
  reportCrawlProgress,
  formatSearchFailureReason,
  formatSearchStatusDetail,
  recordStartupSiteSearchStatus,
  fetchImpl = (...args) => fetch(...args)
}) {
  function buildStartupSiteSearchQueries(companyName, selectedQueries = []) {
    const seen = new Set();
    const queries = [];
    const addCompanyVariants = () => {
      for (const variant of buildCompanyNameVariants(companyName)) {
        addStartupSiteSearchQuery(queries, seen, {
          key: queries.length === 0 ? "创业站点/公司名" : `创业站点/别名${queries.length + 1}`,
          query: variant
        });
      }
    };
    const addSpecificQueries = () => {
      for (const item of selectedQueries || []) {
        addStartupSiteSearchQuery(queries, seen, {
          key: `创业站点/${item.key || "补充检索"}`,
          section: item.section || "",
          query: item.query
        });
      }
    };
    const preferSpecific = (selectedQueries || []).some((item) => /补搜/.test(String(item.key || "")));
    if (preferSpecific) {
      addSpecificQueries();
      addCompanyVariants();
    } else {
      addCompanyVariants();
      addSpecificQueries();
    }
    return queries.slice(0, startupSiteSearchQueryLimit);
  }

  function buildGenericStartupSiteSearchQueries(selectedQueries = []) {
    const seen = new Set();
    const queries = [];
    for (const item of selectedQueries || []) {
      addStartupSiteSearchQuery(queries, seen, {
        key: `创业站点/${item.key || "检索"}`,
        section: item.section || "",
        query: item.query
      });
    }
    return queries.slice(0, startupSiteSearchQueryLimit);
  }

  async function fetchStartupSiteSearchResult(companyName, queries, context = {}, sites = STARTUP_SITE_SEARCHES, options = {}) {
    if (!queries.length) return { pages: [], failures: [] };
    const selectedSites = (sites || []).filter(Boolean);
    if (!selectedSites.length) return { pages: [], failures: [] };
    const settled = await Promise.allSettled(selectedSites.map((site) => fetchStartupSiteSearchForSite(site, queries, context)));
    const aborted = settled.find(item => item.status === "rejected" && isAbortError(item.reason));
    if (aborted) throw aborted.reason;
    throwIfAborted(context.signal);
    const failures = settled.flatMap(item => item.status === "fulfilled" ? item.value.failures : [{
      code: item.reason?.code || "SEARCH_PROVIDER_FAILED", message: item.reason?.message || String(item.reason)
    }]);
    const pages = dedupePagesByUrl(settled
      .filter((item) => item.status === "fulfilled")
      .flatMap((item) => item.value.pages || []))
      .filter((page) => page.url && isUsefulPublicUrl(page.url) && (options.strictCompanyMatch === false || searchHintMatchesCompany(page, companyName)))
      .slice(0, maxCandidatePages);
    await audit.record("crawler.startup_site_search", {
      actor: "创业站点站内搜索",
      companyName,
      queries: queries.map((item) => item.query),
      sites: selectedSites.map((item) => item.name),
      candidatePages: pages.length,
      failures
    });
    return { pages, failures };
  }

  async function fetchStartupSiteSearchPages(companyName, queries, context = {}, sites = STARTUP_SITE_SEARCHES, options = {}) {
    const result = await fetchStartupSiteSearchResult(companyName, queries, context, sites, options);
    return result.pages;
  }

  async function fetchStartupSiteSearchForSite(site, queries, context = {}) {
    const pages = [];
    const failures = [];
    for (const query of queries) {
      try {
        const execute = () => fetchStartupSiteSearchPage(site, query, context);
        const found = context.searchCheckpoint?.run
          ? await context.searchCheckpoint.run({ provider: "StartupSites", site: site.id || site.name,
            query, searchUrl: site.buildUrl(query.query) }, execute)
          : await execute();
        pages.push(...found);
        if (pages.length >= searchResultLimit) break;
      } catch (error) {
        if (isAbortError(error) || context.signal?.aborted) throw error;
        failures.push({ code: error.code || "SEARCH_PROVIDER_FAILED", message: error.message || String(error),
          statusCode: error.statusCode || 0, provider: site.name, query: query.query,
          queryKey: query.key || "", pageNo: 1 });
      }
    }
    return { pages: dedupePagesByUrl(pages).slice(0, searchResultLimit), failures };
  }

  async function fetchStartupSiteSearchPage(site, query, context = {}) {
    throwIfAborted(context.signal);
    const searchUrl = site.buildUrl(query.query);
    reportCrawlProgress(context, `正在搜索 ${site.name}`, searchUrl);
    const startedAt = Date.now();
    let statusCode = 0;
    try {
      const controller = signalWithTimeout(context.signal, defaultSearchTimeoutMs);
      try {
        const response = await fetchImpl(searchUrl, {
          signal: controller.signal,
          headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": "EnterpriseWiki/0.1" }
        });
        statusCode = response.status;
        if (!response.ok) throw new Error(`${site.name} HTTP ${response.status}`);
        return buildStartupSiteSearchPageResults(site, query, searchUrl, await response.text(), startedAt, statusCode, context);
      } finally {
        controller.clear();
      }
    } catch (error) {
      if (context.signal?.aborted || isAbortError(error)) throw error;
      recordStartupSiteSearchFailure(site, searchUrl, statusCode, startedAt, error, context);
      throw Object.assign(new Error(`${site.name} 站内搜索失败：${formatSearchFailureReason({ statusCode, reason: error.message || String(error), elapsedMs: Date.now() - startedAt })}`), {
        code: error.code || "SEARCH_PROVIDER_FAILED", statusCode
      });
    }
  }

  function buildStartupSiteSearchPageResults(site, query, searchUrl, html, startedAt, statusCode, context) {
    const results = dedupeStartupSiteSearchResults(extractStartupSiteSearchResults(site, html, searchUrl))
      .slice(0, searchResultLimit)
      .map((item) => ({
        url: item.url,
        title: item.title || `${site.name} 站内搜索结果`,
        intent: `创业站点/${site.name}`,
        query: query.query,
        section: query.section || query.key || "",
        searchSummary: item.title ? `${site.name}：${item.title}` : `${site.name} 站内搜索：${query.query}`,
        rawText: "",
        fullText: false,
        crawledAt: new Date().toISOString()
      }));
    recordStartupSiteSearchStatus(site, {
      statusCode,
      ok: true,
      elapsedMs: Date.now() - startedAt,
      resultCount: results.length,
      reason: "",
      url: searchUrl
    });
    reportCrawlProgress(context, `完成搜索 ${site.name}`, formatSearchStatusDetail({
      url: searchUrl,
      statusCode,
      elapsedMs: Date.now() - startedAt,
      resultCount: results.length
    }));
    return results;
  }

  function recordStartupSiteSearchFailure(site, searchUrl, statusCode, startedAt, error, context) {
    const elapsedMs = Date.now() - startedAt;
    const reason = error.message || String(error);
    recordStartupSiteSearchStatus(site, { statusCode, ok: false, elapsedMs, resultCount: 0, reason, url: searchUrl });
    reportCrawlProgress(context, `搜索 ${site.name} 失败`, formatSearchStatusDetail({ url: searchUrl, statusCode, elapsedMs, reason }));
  }

  return {
    buildGenericStartupSiteSearchQueries,
    buildStartupSiteSearchQueries,
    fetchStartupSiteSearchResult,
    fetchStartupSiteSearchPages
  };
}

function addStartupSiteSearchQuery(queries, seen, item) {
  const query = String(item?.query || "").trim();
  const key = query.replace(/\s+/g, "").toLowerCase();
  if (!query || seen.has(key)) return;
  seen.add(key);
  queries.push({ ...item, query });
}

function extractStartupSiteSearchResults(site, html, searchUrl) {
  const anchorResults = [];
  for (const match of String(html || "").matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const rawHref = decodeHtml(match[1]);
    let url = "";
    try {
      url = new URL(rawHref, searchUrl).toString();
    } catch {
      url = "";
    }
    if (url && startupSiteResultUrlMatches(site, url)) {
      anchorResults.push({ url, title: cleanAnchorText(match[2]) });
    }
  }
  if (anchorResults.length) return anchorResults;
  return extractSearchResultUrls(html, searchUrl)
    .filter((url) => startupSiteResultUrlMatches(site, url))
    .map((url) => ({ url, title: "" }));
}

function cleanAnchorText(value) {
  return decodeHtml(String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function startupSiteResultUrlMatches(site, value) {
  if (!startupSiteUrlMatches(site, value) || startupSiteSearchUrlMatches(site, value)) return false;
  if (!site.resultPathPatterns?.length) return true;
  try {
    const url = new URL(value);
    return site.resultPathPatterns.some((pattern) => pattern.test(url.pathname));
  } catch {
    return false;
  }
}

function dedupeStartupSiteSearchResults(items) {
  const seen = new Set();
  const results = [];
  for (const item of items || []) {
    const url = normalizeUrlDedupKey(item?.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    results.push({ ...item, url });
  }
  return results;
}

function startupSiteUrlMatches(site, value) {
  try {
    const url = new URL(value);
    return site.hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function startupSiteSearchUrlMatches(site, value) {
  try {
    const url = new URL(value);
    return site.searchPathPatterns.some((pattern) => pattern.test(url.pathname));
  } catch {
    return false;
  }
}

module.exports = { createStartupSiteSearchService };
