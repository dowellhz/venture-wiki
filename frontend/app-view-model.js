(function () {
  const WIKI_ROUTE_VIEWS = ["wiki", "us", "legal", "ingest", "review", "qa", "sources", "radar", "status", "us-radar", "user", "admin", "feishu"];
  const DirectoryRouteState = typeof require === "function"
    ? require("./app-directory-route-state.js")
    : window.WikiAppDirectoryRouteState;
  const TypeFilterState = typeof require === "function"
    ? require("./app-type-filter-state.js")
    : window.WikiAppTypeFilterState;
  const IndustryEntryContentType = typeof require === "function"
    ? require("../shared/industry-entry-content-type.js")
    : window.WikiIndustryEntryContentType;
  const { RESEARCH_REPORT, normalizeIndustryEntryContentType } = IndustryEntryContentType;
  const {
    directoryLayout,
    directoryRoutePatch,
    normalizeDirectoryUiAliases,
    currentCompanyDirectoryRoute,
    getLastDirectoryRoute,
    currentPersonDirectoryRoute
  } = DirectoryRouteState;

  function create(deps = {}) {
    const {
      getState,
      setState,
      getUiState,
      setUiState,
      initialUiState = {},
      templates = {},
      canAccessView = () => true
    } = deps;
    let uiState = { ...initialUiState };
    const runtimeState = createAppViewRuntimeState();

    function state() {
      const value = typeof getState === "function" ? getState() : {};
      return value && typeof value === "object" ? value : {};
    }

    function ui() {
      const value = typeof getUiState === "function" ? getUiState() : uiState;
      return value && typeof value === "object" ? value : {};
    }

    function commitUi(nextUi = {}) {
      uiState = normalizeDirectoryUiAliases(nextUi);
      if (typeof setUiState === "function") setUiState(uiState);
      return uiState;
    }

    function patchUi(patch = {}) {
      return commitUi({ ...ui(), ...patch });
    }

    function getUiStateSnapshot() {
      return ui();
    }

    function setUiStateSnapshot(nextUi = {}) {
      return commitUi({ ...ui(), ...(nextUi && typeof nextUi === "object" ? nextUi : {}) });
    }

    function replaceState(nextState) {
      if (typeof setState === "function") setState(nextState || {});
    }

    function getMetrics() {
      const current = state();
      if (current.__workspacePending) return { entries: "…", drafts: "…", sources: "…", versions: "…" };
      const counts = current.counts || {};
      const entries = Array.isArray(current.entries) ? current.entries : [];
      const drafts = Array.isArray(current.drafts) ? current.drafts : [];
      const sources = Array.isArray(current.sources) ? current.sources : [];
      return {
        entries: Number.isFinite(Number(counts.entries)) ? Number(counts.entries) : entries.length,
        drafts: Number.isFinite(Number(counts.drafts)) ? Number(counts.drafts) : drafts.length,
        sources: Number.isFinite(Number(counts.sources)) ? Number(counts.sources) : sources.length,
        versions: entries.reduce((sum, entry) => sum + (Array.isArray(entry?.versions) ? entry.versions.length : 0), 0)
      };
    }

    function getTypeFilters() {
      const current = state();
      const currentUi = ui();
      const active = !currentUi.currentView || currentUi.currentView === "wiki" ? (currentUi.wikiDirectoryType || currentUi.activeType || "") : "";
      const filters = TypeFilterState.getTypeFilters({ current, templates, active });
      return current.__workspacePending ? filters.map((filter) => ({ ...filter, count: "…" })) : filters;
    }

    function getWatchEntries() {
      const entries = Array.isArray(state().entries) ? state().entries : [];
      return entries.filter((entry) => entry?.watch);
    }

    function clearCompanyDirectoryRoute() {
      patchUi({
        ...directoryRoutePatch({ level1: "", level2: "", page: 1 })
      });
    }

    function getLastCompanyDirectoryRoute() {
      return getLastDirectoryRoute(ui(), "lastCompanyDirectoryRoute", currentCompanyDirectoryRoute);
    }

    function getLastPersonDirectoryRoute() {
      return getLastDirectoryRoute(ui(), "lastPersonDirectoryRoute", currentPersonDirectoryRoute);
    }

    function selectWikiHomeRoute() {
      patchUi({
        selectedEntryId: "",
        wikiDirectoryType: "",
        activeType: "全部",
        ...directoryRoutePatch({ level1: "", level2: "", page: 1 }),
        researchGraphFilter: null,
        industryContentType: ""
      });
    }

    function selectWikiTypeRoute(type, options = {}) {
      const wikiDirectoryType = String(type || "");
      const patch = {
        selectedEntryId: "",
        wikiDirectoryType,
        activeType: wikiDirectoryType || "全部",
        ...directoryRoutePatch({ page: options.page }),
        researchGraphFilter: normalizeResearchGraphFilter(options.graphFilter),
        industryContentType: wikiDirectoryType === "行业"
          ? normalizeIndustryEntryContentType(options.contentType) || RESEARCH_REPORT
          : ""
      };
      if (wikiDirectoryType === "人物") {
        Object.assign(patch, directoryRoutePatch({ level1: options.level1 || "", level2: options.level2 || "" }));
      } else if (wikiDirectoryType !== "公司") {
        Object.assign(patch, directoryRoutePatch({ level1: "", level2: "" }));
      }
      patchUi(patch);
    }

    function selectCompanyDirectoryRoute(options = {}) {
      const currentUi = ui();
      patchUi({
        selectedEntryId: "",
        wikiDirectoryType: "公司",
        activeType: "公司",
        ...directoryRoutePatch({
          level1: options.level1 || "",
          level2: options.level2 || "",
          layout: options.layout ?? directoryLayout(currentUi),
          page: options.page
        }),
        researchGraphFilter: null,
        industryContentType: ""
      });
    }

    function selectEntryRoute(entryId) {
      const selectedEntryId = String(entryId || "").trim();
      const entries = Array.isArray(state().entries) ? state().entries : [];
      const entry = entries.find((item) => item?.id === selectedEntryId);
      const currentUi = ui();
      const patch = {
        selectedEntryId,
        activeEntrySourceType: "all",
        wikiDirectoryType: entry?.type || currentUi.wikiDirectoryType || "公司",
        activeType: entry?.type || currentUi.wikiDirectoryType || "全部",
        ...directoryRoutePatch({ level1: "", level2: "", page: 1 }),
        researchGraphFilter: null
      };
      if (!currentUi.selectedEntryId && String(currentUi.wikiDirectoryType || "") === "公司" && (!entry || entry.type === "公司")) {
        patch.lastCompanyDirectoryRoute = currentCompanyDirectoryRoute(currentUi);
      }
      if (!currentUi.selectedEntryId && String(currentUi.wikiDirectoryType || "") === "人物" && (!entry || entry.type === "人物")) {
        patch.lastPersonDirectoryRoute = currentPersonDirectoryRoute(currentUi);
      }
      patchUi(patch);
    }

    function selectPublishedEntryRoute(entryId, fallbackType = "") {
      const selectedEntryId = String(entryId || "").trim();
      const entries = Array.isArray(state().entries) ? state().entries : [];
      const entry = entries.find((item) => item?.id === selectedEntryId);
      patchUi({
        currentView: "wiki",
        selectedEntryId,
        activeEntrySourceType: "all",
        wikiDirectoryType: entry?.type || fallbackType || "公司",
        activeType: entry?.type || fallbackType || "全部",
        ...directoryRoutePatch({ level1: "", level2: "", page: 1 }),
        researchGraphFilter: null
      });
    }

    function selectWikiSearchRoute() {
      patchUi({
        currentView: "wiki",
        selectedEntryId: "",
        activeType: "全部",
        wikiDirectoryType: "",
        ...directoryRoutePatch({ level1: "", level2: "", page: 1 }),
        researchGraphFilter: null,
        industryContentType: "",
        activeEntrySourceType: "all"
      });
    }

    function normalizeResearchGraphFilter(filter = null) {
      if (!filter) return null;
      const nodeType = String(filter.nodeType || "").trim();
      const key = String(filter.key || "").trim();
      const label = String(filter.label || "").trim();
      if (!nodeType || (!key && !label)) return null;
      return { nodeType, key, label: label || key };
    }

    function selectDraftRoute(draftId) {
      const routeDraftId = String(draftId || "").trim();
      const drafts = Array.isArray(state().drafts) ? state().drafts : [];
      const selectedDraftId = routeDraftId
        ? routeDraftId
        : (ui().selectedDraftId || drafts[0]?.id || "");
      patchUi({ selectedDraftId });
      return selectedDraftId;
    }

    function normalizeRouteView(view) {
      const value = String(view || "wiki").trim();
      const normalized = WIKI_ROUTE_VIEWS.includes(value) ? value : "wiki";
      return canAccessView(normalized) ? normalized : "user";
    }

    function selectView(view) {
      patchUi({ currentView: normalizeRouteView(view) });
    }

    return {
      replaceState,
      patchUi,
      getUiState: getUiStateSnapshot,
      setUiState: setUiStateSnapshot,
      getMetrics,
      getTypeFilters,
      getWatchEntries,
      clearCompanyDirectoryRoute,
      selectWikiHomeRoute,
      selectWikiTypeRoute,
      selectCompanyDirectoryRoute,
      selectEntryRoute,
      selectPublishedEntryRoute,
      selectWikiSearchRoute,
      getLastCompanyDirectoryRoute,
      getLastPersonDirectoryRoute,
      selectDraftRoute,
      normalizeRouteView,
      selectView,
      ...runtimeState
    };
  }

  function createAppViewRuntimeState() {
    let deferredAppRender = false;
    let backendAvailable = false;
    let backendHydrated = false;
    let auditEvents = [];
    return {
      getDeferredAppRender: () => deferredAppRender,
      setDeferredAppRender: (value) => (deferredAppRender = Boolean(value)),
      getBackendAvailable: () => backendAvailable,
      setBackendAvailable: (value) => (backendAvailable = Boolean(value)),
      getBackendHydrated: () => backendHydrated,
      setBackendHydrated: (value) => (backendHydrated = Boolean(value)),
      getAuditEvents: () => auditEvents,
      setAuditEvents: (events = []) => (auditEvents = Array.isArray(events) ? events : [])
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiAppViewModel = api;
})();
