(function initWikiUsCompanyRadarActionController(global) {
  const { escapeAttributeValue } = global.WikiAppUtilityController || require("../app-utility-controller.js");
  const radarConfigForm = typeof require === "function"
    ? require("./radar-config-form.js")
    : global.WikiUsCompanyRadarConfigForm;
  const radarDirectoryDetailActions = typeof require === "function"
    ? require("./radar-directory-detail-actions.js")
    : global.WikiUsCompanyRadarDirectoryDetailActions;
  const directoryHydrationActions = typeof require === "function"
    ? require("./directory-hydration-actions.js")
    : global.WikiUsCompanyDirectoryHydrationActions;
  const radarRenderActions = typeof require === "function"
    ? require("./radar-render-actions.js")
    : global.WikiUsCompanyRadarRenderActions;
  const { defaultReadInputValue, readUsCompanyRadarConfigForm: readRadarConfigForm } = radarConfigForm;
  const { createUsCompanyRadarDirectoryDetailActions } = radarDirectoryDetailActions;
  const { createUsCompanyDirectoryHydrationActions } = directoryHydrationActions;
  const { createUsCompanyRadarRenderActions } = radarRenderActions;

  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      usCompanyRadarViewModel,
      hydrateAuditEvents = async () => {},
      renderUsCompanyDirectory = () => {},
      renderUsCompanyRadar = () => {},
      readInputValue = defaultReadInputValue,
      apiPath = (path) => path,
      getCurrentView = () => "",
      isCurrentUserAdmin = () => false,
      syncUrlState = () => {},
      mergeUsCompanyDetailPayload = () => {},
      windowRef = global,
      documentRef = global.document,
      confirmUser = (message) => windowRef.confirm?.(message),
      alertUser = (message) => windowRef.alert?.(message)
    } = deps;
    const directoryDetailActions = createUsCompanyRadarDirectoryDetailActions({
      apiBase,
      apiClient,
      apiPath,
      usCompanyRadarViewModel,
      hydrateAuditEvents,
      renderUsCompanyDirectory,
      mergeUsCompanyDetailPayload,
      syncUrlState,
      getCurrentView,
      windowRef,
      documentRef,
      confirmUser,
      alertUser
    });
    const directoryHydration = createUsCompanyDirectoryHydrationActions({
      apiBase, apiClient, usCompanyRadarViewModel, getCurrentView,
      renderUsCompanyDirectoryPreservingDetailScroll
    });
    const directoryRouteActions = createUsCompanyDirectoryRouteActions({
      usCompanyRadarViewModel,
      syncUrlState,
      renderUsCompanyDirectory
    });

    let activityRequest = null;
    async function refreshDirectoryActivity() {
      try {
        const payload = await apiClient.requestJson("/api/us-company/radar/status?scope=activity");
        if (!Array.isArray(payload?.candidates)) throw new Error("海外入库任务列表无效");
        const { changed, completed } = usCompanyRadarViewModel.applyDirectoryActivity(payload.candidates);
        const selected = usCompanyRadarViewModel.getRenderState().selectedCompanyId;
        if (getCurrentView() === "us" && changed) {
          if (selected && completed) await refreshSelectedUsCompanyDetail();
          if (!selected && getCurrentView() === "us") renderUsCompanyDirectoryPreservingDetailScroll();
        }
      } catch (error) {
        usCompanyRadarViewModel.failAction(error);
      }
      return usCompanyRadarViewModel.getRenderState();
    }

    async function hydrateUsCompanyRadarStatus(options = {}) {
      if (!apiBase || !apiClient) return usCompanyRadarViewModel.getRenderState();
      if (options.activityOnly) {
        activityRequest ||= refreshDirectoryActivity().finally(() => { activityRequest = null; });
        return activityRequest;
      }
      if (!options.force && !usCompanyRadarViewModel.shouldHydrate({ currentView: getCurrentView(), apiBase })) {
        return usCompanyRadarViewModel.getRenderState();
      }
      usCompanyRadarViewModel.beginHydration();
      try {
        usCompanyRadarViewModel.applyHydratedStatus(await apiClient.requestJson("/api/us-company/radar/status?view=page"));
        if (getCurrentView() === "us") await refreshSelectedUsCompanyDetail();
      } catch (error) {
        usCompanyRadarViewModel.failHydration(error);
      }
      renderCurrentUsView();
      return usCompanyRadarViewModel.getRenderState();
    }

    function readUsCompanyRadarConfigForm() {
      return readRadarConfigForm({ readInputValue });
    }

    async function saveUsCompanyRadarConfig() {
      if (!apiBase || !apiClient) return;
      const usCompanyRadar = readUsCompanyRadarConfigForm();
      usCompanyRadarViewModel.beginAction("save-config");
      renderUsCompanyRadar();
      try {
        const payload = await apiClient.postJson("/api/us-company/config", {
          actor: "US radar 管理页",
          usCompanyRadar
        });
        usCompanyRadarViewModel.applyActionStatus(payload, "已保存 US radar 配置");
        await refreshUsCompanyRadarStatusAfterAction();
        await hydrateAuditEvents();
      } catch (error) {
        usCompanyRadarViewModel.failAction(error);
      }
      renderUsCompanyRadar();
    }

    async function addManualUsCompany() {
      const companyName = String(readInputValue("#usRadarManualCompanyInput") || "").trim();
      if (!apiBase || !apiClient || !companyName) return;
      usCompanyRadarViewModel.beginAction("add-company");
      renderUsCompanyRadar();
      try {
        const payload = await apiClient.postJson("/api/us-company/radar/action", {
          actor: "US radar 管理页",
          action: "add-company",
          companyName
        });
        usCompanyRadarViewModel.applyActionStatus(payload, "已添加 US 公司候选");
        await refreshUsCompanyRadarStatusAfterAction();
        await hydrateAuditEvents();
      } catch (error) {
        usCompanyRadarViewModel.failAction(error);
      }
      renderUsCompanyRadar();
    }

    async function testUsCompanyRadarSearch() {
      const query = String(readInputValue("#usRadarSearchTestInput") || "").trim();
      if (!apiBase || !apiClient || !query) return;
      usCompanyRadarViewModel.beginAction("search-test");
      renderUsCompanyRadar();
      try {
        const payload = await apiClient.postJson("/api/us-company/radar/search-test", {
          actor: "US radar 管理页",
          query,
          config: readUsCompanyRadarConfigForm()
        });
        usCompanyRadarViewModel.applyActionStatus(payload, payload.message || "搜索测试完成");
      } catch (error) {
        usCompanyRadarViewModel.failAction(error);
      }
      renderUsCompanyRadar();
    }

    async function runUsCompanyRadarAction(action, candidateId = "") {
      if (!apiBase || !apiClient || !action) return;
      const extraPayload = action === "submit-evidence-urls"
        ? { urlText: readEvidenceUrlText(candidateId) }
        : {};
      usCompanyRadarViewModel.beginAction(action);
      renderUsCompanyRadar();
      try {
        const payload = await apiClient.postJson("/api/us-company/radar/action", {
          actor: "US radar 管理页",
          action,
          candidateId,
          ...extraPayload
        });
        usCompanyRadarViewModel.applyActionStatus(payload, "操作完成");
        await refreshUsCompanyRadarStatusAfterAction();
        await hydrateAuditEvents();
      } catch (error) {
        usCompanyRadarViewModel.failAction(error);
      }
      renderUsCompanyRadar();
    }

    function readEvidenceUrlText(candidateId = "") {
      const escaped = escapeAttributeValue(candidateId);
      const root = global.document?.querySelector?.("#usCompanyRadarView");
      const element = root?.querySelector?.(`[data-us-radar-evidence-urls="${escaped}"]`)
        || global.document?.querySelector?.(`[data-us-radar-evidence-urls="${escaped}"]`);
      return String(element?.value || "").trim();
    }

    async function refreshUsCompanyRadarStatusAfterAction() {
      if (!apiBase || !apiClient) return;
      const payload = await apiClient.requestJson("/api/us-company/radar/status?view=page");
      usCompanyRadarViewModel.applyHydratedStatus(payload);
      if (getCurrentView() === "us") await refreshSelectedUsCompanyDetail();
    }

    async function refreshSelectedUsCompanyDetail() {
      return directoryDetailActions.refreshSelectedUsCompanyDetail();
    }

    function renderCurrentUsView() {
      if (getCurrentView() === "us") renderUsCompanyDirectoryPreservingDetailScroll();
      else renderUsCompanyRadar();
    }

    function renderUsCompanyDirectoryPreservingDetailScroll() {
      directoryDetailActions.renderUsCompanyDirectoryPreservingDetailScroll();
    }

    async function openUsCompanyDetail(companyId = "", options = {}) {
      return directoryDetailActions.openUsCompanyDetail(companyId, options);
    }

    function closeUsCompanyDetail(options = {}) {
      directoryDetailActions.closeUsCompanyDetail(options);
    }

    async function deleteUsCompanyDetail(companyId = "") {
      return directoryDetailActions.deleteUsCompanyDetail(companyId);
    }

    function downloadUsCompanyPdf(companyId = "") {
      directoryDetailActions.downloadUsCompanyPdf(companyId);
    }

    function setUsCompanyRadarFilter(filter = "all") {
      usCompanyRadarViewModel.setRadarFilter(filter);
      renderUsCompanyRadar();
    }

    function setUsCompanyRadarSearch(query = "") {
      usCompanyRadarViewModel.setRadarSearch(query);
      renderUsCompanyRadar();
    }

    return {
      ...createUsCompanyRadarRenderActions({
        $,
        apiBase,
        directoryHydration,
        getCurrentView,
        isCurrentUserAdmin,
        hydrateUsCompanyRadarStatus,
        usCompanyRadarViewModel
      }),
      hydrateUsCompanyRadarStatus,
      readUsCompanyRadarConfigForm,
      saveUsCompanyRadarConfig,
      addManualUsCompany,
      testUsCompanyRadarSearch,
      runUsCompanyRadarAction,
      ...directoryRouteActions,
      openUsCompanyDetail,
      closeUsCompanyDetail,
      deleteUsCompanyDetail,
      downloadUsCompanyPdf,
      supplementUsCompanySources: directoryDetailActions.supplementUsCompanySources,
      setUsCompanyRadarFilter,
      setUsCompanyRadarSearch
    };
  }

  function createUsCompanyDirectoryRouteActions({ usCompanyRadarViewModel, syncUrlState, renderUsCompanyDirectory }) {
    const applyAndRender = (update) => (value) => {
      update(value);
      syncUrlState();
      renderUsCompanyDirectory();
    };
    return {
      setUsCompanyDirectoryFilter: applyAndRender((filter = "all") => usCompanyRadarViewModel.setDirectoryFilter(filter)),
      setUsCompanyDirectoryLayout: applyAndRender((layout = "cards") => usCompanyRadarViewModel.setDirectoryLayout(layout)),
      setUsCompanyDirectoryCategory: applyAndRender((category = "") => {
        const current = usCompanyRadarViewModel.getRenderState?.();
        usCompanyRadarViewModel.clearCompanyDetail?.();
        if (!current?.selectedCompanyId || current.directoryCategory !== category) {
          usCompanyRadarViewModel.setDirectoryCategory(category);
        }
      }),
      setUsCompanyDirectoryPage: applyAndRender((page = 1) => usCompanyRadarViewModel.setDirectoryPage(page)),
      setUsCompanyDirectorySearch: applyAndRender((query = "") => usCompanyRadarViewModel.setDirectorySearch(query)),
      applyUsCompanyDirectoryRoute: (route = {}) => {
        usCompanyRadarViewModel.applyDirectoryRoute?.(route);
        return usCompanyRadarViewModel.getRenderState();
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
