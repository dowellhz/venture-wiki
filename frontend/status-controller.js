(function initWikiStatusController(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      apiClient = null,
      statusViewModel,
      statusView,
      adminView,
      getAuditEvents = () => [],
      getCurrentView = () => "",
      escapeHtml = (value) => String(value || ""),
      formatDisplayTimestamp = (value) => String(value || ""),
      setTimer = (...args) => global.setTimeout(...args),
      clearTimer = (timer) => global.clearTimeout(timer),
      activePollMs = 5000,
      idlePollMs = 30000,
      confirmAction = (message) => typeof global.confirm === "function" ? global.confirm(message) : true
    } = deps;
    let refreshTimer = null;
    const detailRequests = new Map();

    function render(options = {}) {
      renderStatusPanel();
      renderAuditTrail();
      if (statusViewModel.shouldHydrate({ apiBase, refresh: options.refresh })) {
        hydrate({ background: false }).catch(() => {});
      } else {
        scheduleRefresh();
      }
    }

    async function hydrate(options = {}) {
      if (!apiBase || !apiClient) return null;
      clearRefreshTimer();
      statusViewModel.beginHydration();
      if (options.background !== true) renderStatusPanel();
      try {
        const [status, operations] = await Promise.all([
          apiClient.requestJson("/api/system-status"),
          apiClient.requestJson("/api/operations?limit=100")
        ]);
        statusViewModel.applyPayload({ status, operations });
      } catch (error) {
        statusViewModel.failHydration(error);
      }
      if (getCurrentView() === "status") {
        renderStatusPanel();
        renderAuditTrail();
      }
      scheduleRefresh();
      return statusViewModel.getState();
    }

    function refresh() {
      clearRefreshTimer();
      return render({ refresh: true });
    }

    function setOperationFilter(kind, value) {
      if (!["source", "state"].includes(kind)) return null;
      statusViewModel.setOperationFilter({ [kind]: value });
      renderStatusPanel();
      return statusViewModel.getState();
    }

    async function loadOperationDetail(runId) {
      const id = String(runId || "").trim();
      if (!id || !apiBase || !apiClient) return null;
      const existing = (statusViewModel.getState().operations?.runs || [])
        .find((run) => run.id === id);
      if (existing?.detailLoaded) return existing;
      if (detailRequests.has(id)) return detailRequests.get(id);
      const request = (async () => {
        try {
          const result = await apiClient.requestJson(`/api/operations/${encodeURIComponent(id)}`);
          if (!result?.run) throw new Error(result?.error || "运行详情读取失败");
          statusViewModel.applyOperationRun(result.run);
          const run = (statusViewModel.getState().operations?.runs || [])
            .find((item) => item.id === id) || result.run;
          if (getCurrentView() === "status") {
            statusView.replaceOperationRun?.({
              $,
              run,
              escapeHtml,
              formatDisplayTimestamp
            });
          }
          return run;
        } catch (error) {
          if (getCurrentView() === "status") {
            statusView.renderOperationDetailError?.({
              $,
              runId: id,
              error: error?.message || String(error),
              escapeHtml
            });
          }
          return null;
        } finally {
          detailRequests.delete(id);
        }
      })();
      detailRequests.set(id, request);
      return request;
    }

    async function cancelOperation(runId) {
      const id = String(runId || "").trim();
      const run = findOperationRun(id);
      const action = (run?.actions || []).find((item) => item.type === "cancel_job");
      if (!id || !run || !action || !apiBase || typeof apiClient?.postJson !== "function") return null;
      if (!confirmAction(`确定终止“${run.title || "该任务"}”吗？已持久化内容和检查点会保留。`)) return null;
      applyOperationActionState(id, action.id, "pending", "正在请求安全终止任务…");
      try {
        const result = await apiClient.postJson(`/api/operations/${encodeURIComponent(id)}/cancel`, {});
        if (!result || result.ok === false) throw new Error(result?.error || "任务终止失败");
        applyOperationActionState(
          id,
          action.id,
          "success",
          result.alreadyFinished
            ? "任务已经结束，状态将在下次刷新时同步。"
            : "终止请求已发送，正在等待任务安全收尾。"
        );
        scheduleRefresh(1000);
        return result;
      } catch (error) {
        applyOperationActionState(id, action.id, "error", error?.message || String(error));
        return null;
      }
    }

    function applyOperationActionState(runId, actionId, status, message) {
      statusViewModel.setOperationActionState(runId, { actionId, status, message });
      const run = findOperationRun(runId);
      if (getCurrentView() === "status" && run) {
        statusView.replaceOperationRun?.({
          $,
          run,
          escapeHtml,
          formatDisplayTimestamp
        });
      }
    }

    function findOperationRun(runId) {
      return (statusViewModel.getState().operations?.runs || [])
        .find((run) => run.id === runId) || null;
    }

    function renderStatusPanel() {
      statusView.renderStatusView({
        $,
        ...statusViewModel.getState(),
        escapeHtml,
        formatDisplayTimestamp
      });
    }

    function renderAuditTrail() {
      adminView?.renderAuditTrail?.({ $, auditEvents: getAuditEvents(), escapeHtml });
    }

    function scheduleRefresh(delayOverride = null) {
      clearRefreshTimer();
      if (!apiBase || !apiClient || getCurrentView() !== "status") return;
      const runs = statusViewModel.getState().operations?.runs || [];
      const hasActive = runs.some((run) => (
        run.kind !== "worker_process"
        && (run.state === "queued" || run.state === "running")
      ));
      refreshTimer = setTimer(async () => {
        refreshTimer = null;
        if (getCurrentView() !== "status") return;
        await hydrate({ background: true });
      }, Number.isFinite(delayOverride) ? delayOverride : (hasActive ? activePollMs : idlePollMs));
      refreshTimer?.unref?.();
    }

    function clearRefreshTimer() {
      if (refreshTimer === null) return;
      clearTimer(refreshTimer);
      refreshTimer = null;
    }

    return {
      render,
      hydrate,
      cancelOperation,
      loadOperationDetail,
      refresh,
      setOperationFilter
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiStatusController = api;
})(typeof window !== "undefined" ? window : globalThis);
