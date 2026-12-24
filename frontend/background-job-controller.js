(function initWikiBackgroundJobController(global) {
  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient,
      getPending,
      patchPending,
      setBackendProgress,
      clearPending,
      buildRecoverProgressEvent,
      buildExpiredProgressEvent,
      buildPollingRetryPatch,
      applyLiveJobProgressEvents,
      clearLiveEntryUpdates,
      setPendingStage,
      failPending,
      cancelPending,
      render,
      renderDrafts,
      renderEntryDetailFromLiveUpdate,
      getCurrentView,
      getSelectedEntryId,
      setState,
      refreshState = async () => null,
      setBackendAvailable,
      selectDraftAfterCompletion,
      switchView,
      schedule = (callback, delayMs) => setTimeout(callback, delayMs),
      now = () => new Date().toISOString()
    } = deps;

    function isAvailable() {
      return Boolean(apiBase && apiClient);
    }

    async function poll(jobId, options = {}) {
      if (!isAvailable() || !jobId) return;
      const pendingId = getPending?.()?.id;
      try {
        const payload = await apiClient.requestJson(`/api/jobs/status?jobId=${encodeURIComponent(jobId)}`);
        const currentPending = getPending?.();
        if (!currentPending || currentPending.id !== pendingId || currentPending.status !== "running") return;
        patchPending?.({ pollFailures: 0 });
        if (payload.status === "queued" || payload.status === "running") {
          handleRunningPayload(jobId, payload, options);
          return;
        }
        if (payload.status === "completed") {
          await handleCompletedPayload(payload, options);
          return;
        }
        if (payload.status === "cancelled") {
          cancelPending?.();
          return;
        }
        if (payload.status === "missing" || payload.ok === false) {
          await handleMissingPayload(jobId, payload, options);
          return;
        }
        throw new Error(payload.error || "后台任务失败");
      } catch (error) {
        handlePollingError(jobId, pendingId, error, options);
      }
    }

    function handleRunningPayload(jobId, payload = {}, options = {}) {
      const progress = payload.progress || {};
      const events = Array.isArray(payload.progressEvents) ? payload.progressEvents : [];
      const displayEvents = buildDisplayEvents(payload, events, options);
      const latestProgress = displayEvents.at(-1) || (progress.message ? progress : null);
      setBackendProgress?.(displayEvents.length ? displayEvents : (latestProgress ? [latestProgress] : []));
      const liveChanged = Boolean(applyLiveJobProgressEvents?.(events));
      setPendingStage?.(
        Number.isFinite(Number(progress.stageIndex)) ? Number(progress.stageIndex) : (options.stageIndex ?? 2),
        progress.message || options.runningMessage || "后台正在处理资料，完成后会自动显示更新结果。"
      );
      if (liveChanged && getCurrentView?.() === "wiki" && getSelectedEntryId?.()) {
        renderEntryDetailFromLiveUpdate?.();
      }
      renderDrafts?.();
      schedule(() => poll(jobId, options), options.intervalMs || 2000);
    }

    async function handleCompletedPayload(payload = {}, options = {}) {
      const result = payload.result || {};
      if (!result.ok) throw new Error(result.error || "后台任务失败");
      const finalEvents = Array.isArray(payload.progressEvents) ? payload.progressEvents : [];
      if (getPending?.() && finalEvents.length) {
        setBackendProgress?.(finalEvents);
        applyLiveJobProgressEvents?.(finalEvents);
      }
      if (result.state) {
        setState?.(result.state);
      } else if (result.stateRefreshRequired) {
        await refreshClientState();
      }
      clearLiveEntryUpdates?.();
      setBackendAvailable?.(true);
      clearPending?.();
      selectDraftAfterCompletion?.(result.draftId);
      let completedView = options.completedView || "review";
      if (options.onCompleted) {
        const requestedView = options.onCompleted(result);
        if (requestedView) completedView = requestedView;
      }
      switchView?.(completedView);
      render?.();
    }

    async function handleMissingPayload(jobId, payload = {}, options = {}) {
      if (isAvailable()) {
        try {
          await refreshClientState();
        } catch {
          // Keep the local pending card if the state refresh also fails.
        }
      }
      if (!options.restartedAfterMissing && typeof options.onMissingJob === "function") {
        patchPending?.({
          backendProgress: [buildRecoverProgressEvent?.({
            stageIndex: options.stageIndex ?? 2,
            detail: payload.error || "任务不存在或已过期"
          })]
        });
        render?.();
        const restarted = await options.onMissingJob({ previousJobId: jobId, payload });
        if (restarted?.jobId) {
          poll(restarted.jobId, { ...options, restartedAfterMissing: true });
          return;
        }
      }
      patchPending?.({
        backendProgress: [buildExpiredProgressEvent?.({
          stageIndex: options.stageIndex ?? 2,
          detail: payload.error || "任务不存在或已过期"
        })]
      });
      throw new Error(payload.error || "任务不存在或已过期，请重新提交入库任务。");
    }

    async function refreshClientState() {
      const state = await refreshState();
      if (state) setState?.(state);
      return state;
    }

    function handlePollingError(jobId, pendingId, error, options = {}) {
      const currentPending = getPending?.();
      if (currentPending && currentPending.id === pendingId && currentPending.status === "running" && isNetworkFetchError(error)) {
        const pollFailures = Number(currentPending.pollFailures || 0) + 1;
        patchPending?.(buildPollingRetryPatch?.({
          pollFailures,
          detail: error.message || "Failed to fetch"
        }));
        renderDrafts?.();
        if (pollFailures <= Number(options.maxPollFailures || 12)) {
          schedule(() => poll(jobId, options), options.retryIntervalMs || 3000);
          return;
        }
      }
      failPending?.(`${options.failurePrefix || "后台处理失败"}：${error.message}`);
    }

    function buildDisplayEvents(payload = {}, events = [], options = {}) {
      if (!payload.resumed || events.some((event) => event?.stage === "resume")) return events;
      const progress = payload.progress || {};
      return [{
        stage: "resume",
        stageIndex: Number.isFinite(Number(progress.stageIndex)) ? Number(progress.stageIndex) : (options.stageIndex ?? 2),
        message: "服务重启后已恢复任务，正在继续处理。",
        detail: payload.shutdownAt ? `上次中断时间：${payload.shutdownAt}` : "",
        status: "running",
        updatedAt: now()
      }, ...events];
    }

    async function postJsonWithNetworkRetry(route, body, options = {}) {
      const retries = Number(options.retries ?? 1);
      try {
        return await apiClient.postJson(route, body);
      } catch (error) {
        if (retries <= 0 || !isNetworkFetchError(error)) throw error;
        await delay(Number(options.delayMs || 900));
        try {
          return await apiClient.postJson(route, body);
        } catch (retryError) {
          if (isNetworkFetchError(retryError)) {
            throw new Error("无法连接后端服务。请确认 node server.mjs 正在运行，然后重新提交。");
          }
          throw retryError;
        }
      }
    }

    function delay(ms) {
      return new Promise((resolve) => {
        schedule(resolve, ms);
      });
    }

    return {
      poll,
      postJsonWithNetworkRetry,
      buildDisplayEvents,
      isNetworkFetchError
    };
  }

  function isNetworkFetchError(error) {
    return error?.name === "TypeError" || /Failed to fetch|NetworkError|Load failed|fetch failed/i.test(String(error?.message || error || ""));
  }

  const api = { create, isNetworkFetchError };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiBackgroundJobController = api;
})(typeof window !== "undefined" ? window : globalThis);
