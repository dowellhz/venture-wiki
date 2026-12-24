(function initWikiCompanyDirectoryPageDataService(global) {
  const pageStateApi = typeof require === "function"
    ? require("./directory-page-state.js")
    : global.WikiDirectoryPageState;
  const {
    STATUS,
    createDirectoryPageState,
    createDirectoryRouteKey
  } = pageStateApi || {};
  const pagination = typeof require === "function"
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { COMPANY_DIRECTORY_PAGE_SIZE, getDirectoryPageSize } = pagination;

  function create({
    wikiDirectoryViewModel,
    wikiDirectoryClient = null
  } = {}) {
    async function readCompanyPageState(options = {}) {
      const pageSize = Number.isFinite(Number(options.pageSize)) ? Number(options.pageSize) : COMPANY_DIRECTORY_PAGE_SIZE;
      const route = buildCompanyRoute({ pageSize, route: options.route });
      const cachedState = options.preferCache === false ? null : readCachedCompanyPageState({ pageSize, route });
      if (cachedState) return cachedState;

      if (wikiDirectoryClient?.fetchEntries) {
        try {
          const remotePage = await wikiDirectoryClient.fetchEntries({
            type: "公司",
            page: route.page,
            pageSize,
            level1: route.level1,
            level2: route.level2,
            ...(route.stageFilters.length ? { stageFilters: route.stageFilters } : {}),
            ...(route.categoryFilters.length ? { categoryFilters: route.categoryFilters } : {})
          });
          if (remotePage) {
            const normalized = normalizeCompanyPage(remotePage, pageSize);
            wikiDirectoryViewModel?.setRemoteCompanyPage?.(route, normalized);
            return createDirectoryPageState({ route, page: normalized, source: "remote" });
          }
        } catch (error) {
          const fallback = readLocalCompanyPage(pageSize);
          if (hasUsableDirectoryPage(fallback)) return createDirectoryPageState({ route, page: fallback, source: "local-fallback" });
          return createDirectoryPageState({ route, error, source: "remote", status: STATUS?.ERROR || "error" });
        }
      }

      const page = readLocalCompanyPage(pageSize);
      if (wikiDirectoryClient?.fetchEntries && !hasUsableDirectoryPage(page)) {
        return createDirectoryPageState({ route, source: "remote", status: STATUS?.LOADING || "loading" });
      }
      return createDirectoryPageState({ route, page, source: "local" });
    }

    async function readCompanyPage(options = {}) {
      const state = await readCompanyPageState(options);
      if (state?.error) throw state.error;
      return state?.page;
    }

    async function prefetchCompanyNeighborPages(page = {}, options = {}) {
      const currentPage = Math.max(1, Number.parseInt(page.currentPage || page.page, 10) || 1);
      const totalPages = Math.max(1, Number.parseInt(page.totalPages, 10) || 1);
      const pageSize = Number.isFinite(Number(options.pageSize)) ? Number(options.pageSize) : COMPANY_DIRECTORY_PAGE_SIZE;
      const route = buildCompanyRoute({ pageSize, route: options.route });
      const neighbors = [currentPage - 1, currentPage + 1]
        .filter((candidate) => candidate >= 1 && candidate <= totalPages);
      return Promise.all(neighbors.map((candidate) => readCompanyPageState({
        pageSize,
        route: { ...route, page: candidate }
      })));
    }

    function readCachedCompanyPageState(options = {}) {
      const pageSize = Number.isFinite(Number(options.pageSize)) ? Number(options.pageSize) : COMPANY_DIRECTORY_PAGE_SIZE;
      const route = buildCompanyRoute({ pageSize, route: options.route });
      const cachedPage = wikiDirectoryViewModel?.getRemoteCompanyPage?.({ pageSize, route });
      if (!cachedPage) return null;
      if (createDirectoryRouteKey && createDirectoryRouteKey(route) !== createDirectoryRouteKey({ ...route, pageSize })) return null;
      return createDirectoryPageState({ route, page: cachedPage, source: "cache" });
    }

    function readInitialCompanyPageState(options = {}) {
      const pageSize = Number.isFinite(Number(options.pageSize)) ? Number(options.pageSize) : COMPANY_DIRECTORY_PAGE_SIZE;
      const route = buildCompanyRoute({ pageSize, route: options.route });
      const cachedState = readCachedCompanyPageState({ pageSize, route });
      if (cachedState) return cachedState;
      try {
        const page = readLocalCompanyPage(pageSize);
        return page?.pageEntries?.length ? createDirectoryPageState({ route, page, source: "local-initial" }) : null;
      } catch {
        return null;
      }
    }

    async function readTypePageState(type = "", options = {}) {
      const normalizedType = String(type || "").trim();
      const route = buildTypeRoute(normalizedType, options);
      const pageSize = route.pageSize;
      const cachedState = options.preferCache === false ? null : readCachedTypePageState(normalizedType, { ...options, pageSize, route });
      if (cachedState) return cachedState;

      if (normalizedType && wikiDirectoryClient?.fetchEntries) {
        try {
          const remotePage = await wikiDirectoryClient.fetchEntries({
            type: normalizedType,
            page: route.page,
            pageSize,
            ...(normalizedType === "人物" ? {
              level1: route.level1 || "",
              level2: route.level2 || ""
            } : {}),
            graphNodeType: route.graphNodeType || "",
            graphKey: route.graphKey || "",
            graphLabel: route.graphLabel || "",
            ...(route.contentType ? { contentType: route.contentType } : {})
          });
          if (remotePage) {
            const normalized = normalizeTypePage(remotePage, pageSize);
            wikiDirectoryViewModel?.setRemoteTypePage?.(normalizedType, route, normalized);
            return createDirectoryPageState({ route, page: normalized, source: "remote" });
          }
        } catch (error) {
          const fallback = readLocalTypePage(normalizedType, pageSize);
          if (hasUsableDirectoryPage(fallback) && isDirectoryPageForRoute(fallback, route)) {
            return createDirectoryPageState({ route, page: fallback, source: "local-fallback" });
          }
          return createDirectoryPageState({ route, error, source: "remote", status: STATUS?.ERROR || "error" });
        }
      }

      return createDirectoryPageState({
        route,
        page: readLocalTypePage(normalizedType, pageSize),
        source: "local"
      });
    }

    function readCachedTypePageState(type = "", options = {}) {
      const normalizedType = String(type || "").trim();
      if (!normalizedType) return null;
      const route = buildTypeRoute(normalizedType, options);
      const pageSize = route.pageSize;
      const cachedPage = wikiDirectoryViewModel?.getRemoteTypePage?.(normalizedType, { pageSize, route });
      return cachedPage ? createDirectoryPageState({ route, page: cachedPage, source: "cache" }) : null;
    }

    function readInitialTypePageState(type = "", options = {}) {
      const normalizedType = String(type || "").trim();
      if (!normalizedType) return null;
      const route = buildTypeRoute(normalizedType, options);
      const cachedState = readCachedTypePageState(normalizedType, { ...options, pageSize: route.pageSize, route });
      if (cachedState) return cachedState;
      const localPage = readLocalTypePage(normalizedType, route.pageSize);
      if (hasUsableDirectoryPage(localPage) && isDirectoryPageForRoute(localPage, route)) {
        return createDirectoryPageState({ route, page: localPage, source: "local-initial" });
      }
      if (wikiDirectoryClient?.fetchEntries) {
        return createDirectoryPageState({ route, source: "remote", status: STATUS?.LOADING || "loading" });
      }
      return localPage ? createDirectoryPageState({ route, page: localPage, source: "local" }) : null;
    }

    function buildCompanyRoute(options = {}) {
      const currentUi = options.route || (typeof wikiDirectoryViewModel?.getCompanyDirectoryRouteState === "function"
        ? wikiDirectoryViewModel.getCompanyDirectoryRouteState()
        : {});
      return {
        type: "公司",
        page: currentUi.page || currentUi.companyDirectoryPage || 1,
        pageSize: options.pageSize || currentUi.pageSize || COMPANY_DIRECTORY_PAGE_SIZE,
        level1: currentUi.level1 || currentUi.companyDirectoryLevel1 || "",
        level2: currentUi.level2 || currentUi.companyDirectoryLevel2 || "",
        layout: currentUi.layout || currentUi.companyDirectoryLayout || "list",
        stageFilters: normalizeRouteFilters(currentUi.stageFilters),
        categoryFilters: normalizeRouteFilters(currentUi.categoryFilters)
      };
    }

    function buildTypeRoute(type, options = {}) {
      const currentUi = options.route || (typeof wikiDirectoryViewModel?.getTypeDirectoryRouteState === "function"
        ? wikiDirectoryViewModel.getTypeDirectoryRouteState(type)
        : {});
      return {
        type,
        page: currentUi.page || 1,
        pageSize: Number.parseInt(options.pageSize || currentUi.pageSize, 10) || getDirectoryPageSize(type),
        ...(type === "人物" ? {
          level1: currentUi.level1 || "",
          level2: currentUi.level2 || ""
        } : {}),
        graphNodeType: currentUi.graphNodeType || "",
        graphKey: currentUi.graphKey || "",
        graphLabel: currentUi.graphLabel || "",
        ...(type === "行业" ? { contentType: currentUi.contentType || "" } : {})
      };
    }

    function readLocalCompanyPage(pageSize) {
      return wikiDirectoryViewModel?.getCurrentCompanyPage?.({ pageSize, applyListFilters: true }) || null;
    }

    function readLocalTypePage(type, pageSize) {
      const directory = wikiDirectoryViewModel?.getTypeDirectory?.(type) || { entries: [] };
      const entries = Array.isArray(directory.entries) ? directory.entries : [];
      return wikiDirectoryViewModel?.paginateTypeEntries
        ? wikiDirectoryViewModel.paginateTypeEntries(entries, { pageSize })
        : normalizeTypePage({ pageEntries: entries, total: entries.length, currentPage: 1, totalPages: 1 }, pageSize);
    }

    return {
      readCompanyPageState,
      readCompanyPage,
      prefetchCompanyNeighborPages,
      readCachedCompanyPageState,
      readInitialCompanyPageState,
      readTypePageState,
      readCachedTypePageState,
      readInitialTypePageState,
      buildCompanyRoute,
      buildTypeRoute,
      normalizeCompanyEntry,
      normalizeCompanyPage,
      normalizeTypePage
    };
  }

  function normalizeCompanyPage(page, pageSize) {
    return normalizeDirectoryPage(page, pageSize);
  }

  function normalizeTypePage(page, pageSize) {
    return normalizeDirectoryPage(page, pageSize);
  }

  function normalizeDirectoryPage(page, pageSize) {
    const currentPage = Math.max(1, Number.parseInt(page?.currentPage || page?.page, 10) || 1);
    const total = Math.max(0, Number.parseInt(page?.total, 10) || 0);
    const totalPages = Math.max(1, Number.parseInt(page?.totalPages, 10) || 1);
    return {
      ...page,
      currentPage,
      total,
      totalPages,
      pageSize,
      pageEntries: (Array.isArray(page?.pageEntries) ? page.pageEntries : (Array.isArray(page?.entries) ? page.entries : [])).map(normalizeCompanyEntry)
    };
  }

  function normalizeRouteFilters(value) {
    return Array.from(new Set((Array.isArray(value) ? value : []).map((item) => String(item || "").trim()).filter(Boolean))).sort();
  }

  function hasUsableDirectoryPage(page) {
    if (!page) return false;
    const total = Number.parseInt(page.total, 10) || 0;
    const pageEntries = Array.isArray(page.pageEntries)
      ? page.pageEntries
      : (Array.isArray(page.entries) ? page.entries : []);
    return total > 0 || pageEntries.length > 0;
  }

  function isDirectoryPageForRoute(page, route = {}) {
    const routePage = Math.max(1, Number.parseInt(route.page, 10) || 1);
    const currentPage = Math.max(1, Number.parseInt(page?.currentPage || page?.page, 10) || 1);
    return currentPage === routePage;
  }

  function normalizeCompanyEntry(entry = {}) {
    const categoryText = String(entry.categoryText || "").trim();
    const stage = String(entry.stage || "").trim();
    return {
      ...entry,
      companyAliases: Array.isArray(entry.companyAliases) ? entry.companyAliases : [],
      sections: {
        ...(entry.sections || {}),
        ...(categoryText && !entry.sections?.投资领域 ? { 投资领域: categoryText } : {}),
        ...(stage && !entry.sections?.公司阶段 ? { 公司阶段: stage } : {})
      },
      companyIntroData: {
        ...(entry.companyIntroData || {}),
        basicInfo: {
          ...(entry.companyIntroData?.basicInfo || {}),
          ...(stage && !entry.companyIntroData?.basicInfo?.["公司阶段"] ? { 公司阶段: stage } : {})
        }
      }
    };
  }

  const api = {
    create,
    normalizeCompanyEntry,
    normalizeCompanyPage,
    normalizeTypePage
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiCompanyDirectoryPageDataService = api;
})(typeof window !== "undefined" ? window : globalThis);
