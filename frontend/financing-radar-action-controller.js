(function initWikiFinancingRadarActionController(global) {
  const { escapeAttributeValue } = global.WikiAppUtilityController || require("./app-utility-controller.js");
  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      financingRadarViewModel,
      hydrateAuditEvents = async () => {},
      renderFinancingRadar = () => {},
      readInputValue = defaultReadInputValue,
      getCurrentView = () => ""
    } = deps;

    function renderFinancingRadarView({ escapeHtml, formatAuditTime } = {}) {
      const radarRenderState = financingRadarViewModel.getRenderState();
      global.WikiFinancingRadarView?.renderFinancingRadarView({
        $,
        status: radarRenderState.status,
        actionResult: radarRenderState.actionResult,
        radarFilter: radarRenderState.radarFilter,
        escapeHtml,
        formatAuditTime
      });
      if (financingRadarViewModel.shouldHydrate({ currentView: getCurrentView(), apiBase })) {
        hydrateFinancingRadarStatus();
      }
    }

    async function hydrateFinancingRadarStatus(options = {}) {
      if (!apiBase || !apiClient) return;
      if (!options.force && !financingRadarViewModel.shouldHydrate({ currentView: getCurrentView(), apiBase })) return;
      financingRadarViewModel.beginHydration();
      try {
        financingRadarViewModel.applyHydratedStatus(await apiClient.requestJson("/api/financing-radar/status"));
      } catch (error) {
        financingRadarViewModel.failHydration(error);
      }
      renderFinancingRadar();
    }

    function readFinancingRadarConfigForm() {
      return {
        enabled: readInputValue("#radarEnabledInput"),
        intervalHours: readInputValue("#radarIntervalHoursInput"),
        runAt: readInputValue("#radarRunAtInput"),
        runOnStart: readInputValue("#radarRunOnStartInput"),
        lookbackDays: readInputValue("#radarLookbackDaysInput"),
        maxCandidates: readInputValue("#radarMaxCandidatesInput"),
        autoIngestEnabled: readInputValue("#radarAutoIngestInput"),
        autoIngestMaxPerRun: readInputValue("#radarAutoIngestMaxInput"),
        autoUpdateExisting: readInputValue("#radarAutoUpdateExistingInput"),
        feishuNotifyEnabled: readInputValue("#radarFeishuNotifyInput"),
        searchTimeoutSeconds: readInputValue("#radarSearchTimeoutInput")
      };
    }

    async function saveFinancingRadarConfig() {
      if (!apiBase || !apiClient) return;
      const financingRadar = readFinancingRadarConfigForm();
      financingRadarViewModel.beginAction("save-config");
      renderFinancingRadar();
      try {
        const payload = await apiClient.postJson("/api/financing-radar/config", {
          actor: "融资雷达管理页",
          financingRadar
        });
        financingRadarViewModel.applyActionStatus(payload, "已保存雷达配置");
        await hydrateAuditEvents();
      } catch (error) {
        financingRadarViewModel.failAction(error);
      }
      renderFinancingRadar();
    }

    async function runFinancingRadarAction(action, candidateId = "", recovery = {}) {
      if (!apiBase || !apiClient || !action) return;
      const extraPayload = action === "submit-evidence-urls"
        ? { urlText: readEvidenceUrlText(candidateId) }
        : {};
      financingRadarViewModel.beginAction(action);
      renderFinancingRadar();
      try {
        const payload = await apiClient.postJson("/api/financing-radar/action", {
          actor: "融资雷达管理页",
          action,
          candidateId,
          ...extraPayload,
          ...(action === "retry-recovery" ? { taskId: recovery.taskId, expectedRevision: recovery.expectedRevision } : {}),
          ...(["confirm-notification-delivered", "retry-notification-after-verification"].includes(action)
            ? { notifyKey: recovery.notifyKey, expectedRevision: recovery.expectedRevision } : {})
        });
        if (payload?.ok === false) throw new Error(payload.error || "操作失败，请刷新后重试");
        financingRadarViewModel.applyActionStatus(payload, "操作完成");
        await hydrateAuditEvents();
      } catch (error) {
        financingRadarViewModel.failAction(error);
      }
      renderFinancingRadar();
    }

    function setFinancingRadarFilter(filter = "active") {
      financingRadarViewModel.setRadarFilter(filter);
      renderFinancingRadar();
    }

    return {
      renderFinancingRadarView,
      hydrateFinancingRadarStatus,
      readFinancingRadarConfigForm,
      saveFinancingRadarConfig,
      runFinancingRadarAction,
      setFinancingRadarFilter
    };

    function findRadarElement(selector) {
      const root = global.document?.querySelector?.("#financingRadarView");
      return root?.querySelector?.(selector) || global.document?.querySelector?.(selector) || null;
    }

    function readEvidenceUrlText(candidateId = "") {
      const escaped = escapeAttributeValue(candidateId);
      const element = findRadarElement(`[data-radar-evidence-urls="${escaped}"]`);
      return String(element?.value || "").trim();
    }

  }

  function defaultReadInputValue(selector) {
    const element = global.document?.querySelector?.(selector);
    if (!element) return "";
    if (element.type === "checkbox") return Boolean(element.checked);
    return element.value;
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiFinancingRadarActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
