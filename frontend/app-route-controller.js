(function initWikiAppRouteController(global) {
  function create(deps = {}) {
    const {
      getState = () => ({}),
      appViewModel,
      reviewViewModel,
      apiBase = "",
      normalizeRouteView = (view) => view || "wiki",
      normalizeCompanyLookupName = resolveCompanyNameNormalizer(global).normalizeCompanyLookupName,
      parseCompanyAliases = () => [],
      getUsCompanyRouteId = () => "",
      getUsDirectoryRouteState = () => ({}),
      applyUsDirectoryRoute = () => {},
      openUsCompanyRoute = () => {},
      closeUsCompanyRoute = () => {},
      switchView = () => {},
      render = () => {},
      getLocation = () => global.location,
      history = global.history
    } = deps;

    function state() {
      const value = getState();
      return value && typeof value === "object" ? value : {};
    }

    function ui() {
      return appViewModel.getUiState();
    }

    function syncUrlState(options = {}) {
      if (!history?.replaceState) return;
      const location = getLocation();
      const url = new URL(location.href);
      resetRouteParams(url);
      const current = ui();
      url.searchParams.set("view", current.currentView);
      if (current.currentView === "wiki") writeWikiRouteParams(url, current);
      if (current.currentView === "us") {
        writeUsRouteParams(url, getUsDirectoryRouteState(), getUsCompanyRouteId());
      }
      if (current.currentView === "review" && current.selectedDraftId) url.searchParams.set("draft", current.selectedDraftId);
      const nextRoute = url.pathname + url.search;
      const currentRoute = location.pathname + location.search;
      if (nextRoute !== currentRoute && options.preserveHash !== true) url.hash = "";
      const next = url.pathname + url.search + url.hash;
      const currentUrl = currentRoute + location.hash;
      if (next !== currentUrl) history.replaceState({}, "", next);
    }

    function applyRouteFromUrl(options = {}) {
      const params = new URLSearchParams(getLocation().search);
      appViewModel.patchUi({ currentView: normalizeRouteView(params.get("view")) });
      const routeEntryId = params.get("entry") || "";
      const routeDraftId = params.get("draft") || "";
      const routeType = params.get("type") || "";
      const routeUsCompanyId = params.get("usCompany") || "";
      appViewModel.selectDraftRoute(routeDraftId);
      if (ui().currentView === "wiki" && routeEntryId && isUsCompanyRouteEntry(routeEntryId)) {
        appViewModel.patchUi({ currentView: "us" });
        appViewModel.selectWikiHomeRoute();
        openUsCompanyRoute(routeEntryId, { syncUrl: false });
        syncUrlState({ replace: options.replace !== false });
        return;
      }

      if (ui().currentView !== "wiki") {
        appViewModel.selectWikiHomeRoute();
        if (ui().currentView === "us") {
          applyUsDirectoryRoute({
            layout: params.get("layout") || "list",
            page: params.get("page") || "1",
            category: params.get("category") || "",
            q: params.get("q") || "",
            filter: params.get("filter") || "all"
          });
          if (routeUsCompanyId) openUsCompanyRoute(routeUsCompanyId, { syncUrl: false });
          else closeUsCompanyRoute({ syncUrl: false });
        }
        syncUrlState({ replace: options.replace !== false });
        return;
      }

      const entry = routeEntryId ? (state().entries || []).find((item) => item.id === routeEntryId) : null;
      if (entry) {
        appViewModel.selectEntryRoute(entry.id);
      } else if (routeEntryId && apiBase) {
        appViewModel.patchUi({
          selectedEntryId: routeEntryId,
          wikiDirectoryType: routeType || ui().wikiDirectoryType || "公司",
          activeType: routeType || ui().wikiDirectoryType || "全部"
        });
        appViewModel.clearCompanyDirectoryRoute();
      } else if ((routeType || ui().wikiDirectoryType) === "公司") {
        appViewModel.selectCompanyDirectoryRoute({
          level1: params.get("level1") || "",
          level2: params.get("level2") || "",
          layout: params.get("layout") || "list",
          page: params.get("page") || "1"
        });
      } else if ((routeType || ui().wikiDirectoryType) === "人物") {
        appViewModel.selectWikiTypeRoute("人物", {
          level1: params.get("level1") || "",
          level2: params.get("level2") || "",
          page: params.get("page") || "1"
        });
      } else if (routeType) {
        appViewModel.selectWikiTypeRoute(routeType, {
          page: params.get("page") || "1",
          contentType: routeType === "行业" ? params.get("content") || "" : "",
          graphFilter: routeType === "行业" ? {
            nodeType: params.get("graphNodeType") || "",
            key: params.get("graphNodeKey") || "",
            label: params.get("graphNodeLabel") || ""
          } : null
        });
      } else {
        appViewModel.selectWikiHomeRoute();
      }

      syncUrlState({ replace: options.replace !== false });
    }

    function isUsCompanyRouteEntry(entryId = "") {
      const id = String(entryId || "").trim();
      if (!id) return false;
      if (isLikelyUsCompanyId(id)) return true;
      return (state().usCompanyEntries || []).some((item) => String(item?.entryId || item?.id || item?.companyId || "") === id);
    }

    function isLikelyUsCompanyId(entryId = "") {
      return /^us_company(?:_|$)/.test(String(entryId || "").trim());
    }

    function renderWikiRoute() {
      switchView("wiki");
      render();
    }

    function selectCompletedEntryRoute(result = {}, fallbackEntryId = "", fallbackCompanyName = "") {
      const entryId = String(result.entryId || fallbackEntryId || "").trim();
      const companyName = String(result.entryTitle || result.companyName || fallbackCompanyName || "").trim();
      let entry = (state().entries || []).find((item) => item.id === entryId);
      if (!entry && companyName) {
        const normalizedCompany = normalizeCompanyLookupName(companyName);
        entry = (state().entries || []).find((item) => {
          if (item.type !== "公司" || item.status !== "已发布") return false;
          const names = [item.title, ...(parseCompanyAliases(item.companyAliases || ""))];
          return names.some((name) => normalizeCompanyLookupName(name) === normalizedCompany);
        });
      }
      if (!entry) return false;
      appViewModel.selectEntryRoute(entry.id);
      reviewViewModel.selectExistingOrFirstDraft(result.draftId);
      return true;
    }

    function handlePopState() {
      applyRouteFromUrl({ replace: false });
      switchView(ui().currentView, { syncUrl: false });
      render();
    }

    return {
      syncUrlState,
      applyRouteFromUrl,
      renderWikiRoute,
      selectCompletedEntryRoute,
      handlePopState
    };
  }

  function resetRouteParams(url) {
    ["view", "type", "entry", "draft", "level1", "level2", "layout", "page", "category", "q", "filter", "content", "graphNodeType", "graphNodeKey", "graphNodeLabel", "usCompany"]
      .forEach((key) => url.searchParams.delete(key));
  }

  function writeWikiRouteParams(url, current) {
    if (current.selectedEntryId) url.searchParams.set("entry", current.selectedEntryId);
    if (current.wikiDirectoryType) url.searchParams.set("type", current.wikiDirectoryType);
    if (current.selectedEntryId) return;
    const directoryLevel1 = current.directoryLevel1 ?? current.companyDirectoryLevel1;
    const directoryLevel2 = current.directoryLevel2 ?? current.companyDirectoryLevel2;
    const directoryLayout = current.directoryLayout ?? current.companyDirectoryLayout ?? "list";
    const directoryPage = current.directoryPage ?? current.companyDirectoryPage ?? 1;
    if (directoryLevel1) url.searchParams.set("level1", directoryLevel1);
    if (directoryLevel2) url.searchParams.set("level2", directoryLevel2);
    if (current.wikiDirectoryType === "公司" && directoryLayout === "cards") url.searchParams.set("layout", directoryLayout);
    if (directoryPage > 1) url.searchParams.set("page", String(directoryPage));
    if (current.wikiDirectoryType === "行业" && current.researchGraphFilter) {
      url.searchParams.set("graphNodeType", current.researchGraphFilter.nodeType || "");
      url.searchParams.set("graphNodeKey", current.researchGraphFilter.key || "");
      url.searchParams.set("graphNodeLabel", current.researchGraphFilter.label || "");
    }
    if (current.wikiDirectoryType === "行业" && current.industryContentType) {
      url.searchParams.set("content", current.industryContentType);
    }
  }

  function writeUsRouteParams(url, routeState = {}, routeId = "") {
    const state = routeState || {};
    const layout = String(state.directoryLayout || state.layout || "list");
    const page = Math.max(1, Number.parseInt(state.directoryPage || state.page, 10) || 1);
    const category = String(state.directoryCategory || state.category || "").trim();
    const search = String(state.directorySearch || state.q || state.search || "").trim();
    const filter = String(state.directoryFilter || state.filter || "all").trim();
    if (layout === "cards") url.searchParams.set("layout", layout);
    if (page > 1) url.searchParams.set("page", String(page));
    if (category) url.searchParams.set("category", category);
    if (search) url.searchParams.set("q", search);
    if (filter && filter !== "all") url.searchParams.set("filter", filter);
    const usCompanyId = String(routeId || "").trim();
    if (usCompanyId) url.searchParams.set("usCompany", usCompanyId);
  }

  function resolveCompanyNameNormalizer(globalRef) {
    if (globalRef?.CompanyNameNormalizer?.normalizeCompanyLookupName) return globalRef.CompanyNameNormalizer;
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      return require("../shared/company-name-normalizer.js");
    }
    return {
      normalizeCompanyLookupName(value) {
        return String(value || "").trim().toLowerCase();
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppRouteController = api;
})(typeof window !== "undefined" ? window : globalThis);
