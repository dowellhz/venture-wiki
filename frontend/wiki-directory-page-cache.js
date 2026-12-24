(function initWikiDirectoryPageCache(global) {
  const pagination = typeof require === "function"
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const cacheApi = typeof require === "function"
    ? require("../shared/cache-core.js")
    : global.WikiCacheCore;
  const { COMPANY_DIRECTORY_PAGE_SIZE } = pagination;
  const { Cache } = cacheApi || {};
  const DIRECTORY_PAGE_CACHE_TTL_MS = 30_000;
  const DIRECTORY_PAGE_CACHE_MAX_SIZE = 8;

  function create(options = {}) {
    const CacheImpl = options.CacheImpl || Cache;
    if (!CacheImpl) throw new TypeError("Directory page cache requires Cache");
    const ttlMs = Number.isFinite(Number(options.ttlMs)) ? Number(options.ttlMs) : DIRECTORY_PAGE_CACHE_TTL_MS;
    const maxSize = Number.isFinite(Number(options.maxSize)) ? Number(options.maxSize) : DIRECTORY_PAGE_CACHE_MAX_SIZE;
    const remoteCompanyPages = new CacheImpl({ name: "company-directory-pages", ttlMs, maxSize, now: options.now });
    const remoteTypePages = new CacheImpl({ name: "type-directory-pages", ttlMs, maxSize, now: options.now });

    function getRemoteCompanyPage(route = {}, pageSize = COMPANY_DIRECTORY_PAGE_SIZE) {
      const key = buildCompanyPageCacheKey({
        ...route,
        pageSize: Number.isFinite(Number(pageSize)) ? Number(pageSize) : COMPANY_DIRECTORY_PAGE_SIZE
      });
      return remoteCompanyPages.get(key) || null;
    }

    function setRemoteCompanyPage(route = {}, page = null) {
      if (!page) {
        remoteCompanyPages.clear();
        return;
      }
      remoteCompanyPages.set(buildCompanyPageCacheKey(route), page);
    }

    function getRemoteTypePage(type = "", route = {}, pageSize = 10) {
      const key = buildTypePageCacheKey({
        ...route,
        type: String(type || route.type || "").trim(),
        pageSize: Number.isFinite(Number(pageSize)) ? Number(pageSize) : 10
      });
      return remoteTypePages.get(key) || null;
    }

    function setRemoteTypePage(type = "", route = {}, page = null) {
      if (!page) {
        remoteTypePages.clear();
        return;
      }
      remoteTypePages.set(
        buildTypePageCacheKey({ ...route, type: String(type || route.type || "").trim() }),
        page
      );
    }

    function invalidate() {
      remoteCompanyPages.clear();
      remoteTypePages.clear();
    }

    return {
      getRemoteCompanyPage,
      setRemoteCompanyPage,
      getRemoteTypePage,
      setRemoteTypePage,
      invalidate
    };
  }

  function buildCompanyPageCacheKey(route = {}) {
    return [
      route.layout || "list",
      route.level1 || "",
      route.level2 || "",
      Number.parseInt(route.page, 10) || 1,
      Number.parseInt(route.pageSize, 10) || COMPANY_DIRECTORY_PAGE_SIZE,
      normalizeFilterKey(route.stageFilters),
      normalizeFilterKey(route.categoryFilters)
    ].join("\u0001");
  }

  function normalizeFilterKey(value) {
    return (Array.isArray(value) ? value : []).map((item) => String(item || "").trim()).filter(Boolean).sort().join("\u0002");
  }

  function buildTypePageCacheKey(route = {}) {
    return [
      route.type || "",
      Number.parseInt(route.page, 10) || 1,
      Number.parseInt(route.pageSize, 10) || 10,
      route.graphNodeType || "",
      route.graphKey || "",
      route.graphLabel || "",
      route.contentType || ""
    ].join("\u0001");
  }

  const api = {
    DIRECTORY_PAGE_CACHE_MAX_SIZE,
    DIRECTORY_PAGE_CACHE_TTL_MS,
    create,
    buildCompanyPageCacheKey,
    buildTypePageCacheKey
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryPageCache = api;
})(typeof window !== "undefined" ? window : globalThis);
