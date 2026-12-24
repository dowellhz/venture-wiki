(function initWikiBatchIngestController(global) {
  const LAST_BATCH_INGEST_KEY = "enterprise-ai-wiki-last-batch-ingest-v1";
  const ACTIVE_STATUSES = new Set(["pending", "running"]);

  function create({
    $,
    apiClient,
    apiBase,
    escapeHtml,
    rememberUploader,
    hydrateServerState,
    switchView,
    renderApp,
    batchIngestView = global.WikiBatchIngestView?.create?.({ escapeHtml })
  }) {
    let running = false;
    let items = [];
    let batchId = localStorage.getItem(LAST_BATCH_INGEST_KEY) || "";
    let pollTimer = null;
    let deferredResultsRender = false;

    function parseCompanyNames(text) {
      return Array.from(new Set(String(text || "")
        .split(/[\n,，、;；]+/)
        .map((name) => name.trim())
        .filter(Boolean)));
    }

    async function processBatchIngestion(event) {
      event.preventDefault();
      const input = $("#batchCompanyNamesInput");
      const button = $("#batchIngestSubmitBtn");
      const message = $("#batchIngestMessage");
      const uploader = $("#uploaderInput").value.trim() || "未知员工";
      const channel = $("#channelInput").value || "网页上传";
      const companyNames = parseCompanyNames(input?.value || "");
      if (!apiBase) {
        if (message) message.textContent = "请用 node server.mjs 启动后端后再批量导入。";
        return;
      }
      if (!companyNames.length) {
        input?.focus();
        if (message) message.textContent = "请输入至少一个公司名称。";
        return;
      }
      if (running) return;
      running = true;
      items = companyNames.map((name) => ({ name, status: "pending", message: "等待进入队列" }));
      if (button) button.disabled = true;
      renderResults();
      try {
        const result = await apiClient.postJson("/api/batch-ingest", {
          companyNames,
          uploader,
          channel
        });
        if (!result.ok) throw new Error(result.error || "批量导入任务提交失败");
        batchId = result.batchId || "";
        if (batchId) localStorage.setItem(LAST_BATCH_INGEST_KEY, batchId);
        rememberUploader(uploader);
        if (input) input.value = "";
        if (message) message.textContent = `批量导入已提交：${result.count || companyNames.length} 个公司。服务器重启后会自动继续未完成任务。`;
        await pollStatus({ immediate: true });
        startPolling();
      } catch (error) {
        running = false;
        if (button) button.disabled = false;
        if (message) message.textContent = `批量导入提交失败：${error.message}`;
        renderResults();
      }
    }

    async function hydrateLastStatus() {
      if (!apiBase || !batchId) return;
      try {
        await pollStatus({ immediate: true, silent: true });
        if (items.some((item) => ACTIVE_STATUSES.has(item.status))) startPolling();
      } catch {}
    }

    function startPolling() {
      if (!batchId || pollTimer) return;
      pollTimer = setInterval(() => {
        pollStatus().catch(() => {});
      }, 2500);
    }

    function stopPolling() {
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = null;
    }

    async function pollStatus(options = {}) {
      if (!batchId || !apiClient) return null;
      const message = $("#batchIngestMessage");
      const button = $("#batchIngestSubmitBtn");
      const payload = await apiClient.requestJson(`/api/batch-ingest/status?batchId=${encodeURIComponent(batchId)}`);
      if (!payload.ok) throw new Error(payload.error || "读取批量导入状态失败");
      items = (payload.items || []).map(normalizeItem);
      const metrics = payload.metrics || {};
      const queue = payload.queue || {};
      const active = hasActiveMetrics(metrics);
      running = active;
      if (button) button.disabled = active;
      if (message && !options.silent) {
        message.textContent = active
          ? activeStatusMessage(metrics, queue)
          : `批量导入完成：成功 ${metrics.succeeded || 0} 个，失败丢弃 ${metrics.failed || 0} 个。`;
      }
      if (!active) {
        stopPolling();
        await hydrateServerState().catch(() => {});
        if (!options.silent) switchView("review");
      }
      renderResults();
      if (!options.silent && !options.immediate) renderApp();
      return payload;
    }

    function normalizeItem(item) {
      return {
        id: item.id,
        name: item.companyName,
        status: item.status === "discarded" ? "failed" : item.status,
        entryId: item.result?.entryId || "",
        message: itemMessage(item)
      };
    }

    function itemMessage(item) {
      if (item.status === "succeeded") return item.result?.entryTitle || item.result?.companyName || "已入库";
      if (item.status === "discarded" || item.status === "failed") return `已丢弃：${item.error || "入库失败"}`;
      if (item.status === "running") return item.progress?.message || "正在自动入库";
      return "等待服务器处理";
    }

    function activeStatusMessage(metrics = {}, queue = {}) {
      const parts = [
        `批量导入进度：成功 ${metrics.succeeded || 0} 个`,
        `失败丢弃 ${metrics.failed || 0} 个`,
        `本批待处理 ${metrics.pending || 0} 个`,
        `本批入库中 ${metrics.running || 0} 个`
      ];
      const currentName = queue.current?.companyName || "";
      if (currentName) {
        const detail = queue.current?.progress?.message || "正在自动入库";
        parts.push(`服务器当前处理：${currentName}（${detail}）`);
      }
      if (queue.batchPendingAhead > 0) {
        parts.push(`本批前方还有 ${queue.batchPendingAhead} 条等待处理`);
      }
      if ((queue.pending || 0) > 0 || (queue.running || 0) > 0) {
        parts.push(`全局队列：待处理 ${queue.pending || 0} 条，入库中 ${queue.running || 0} 条`);
      }
      return `${parts.join("，")}。`;
    }

    function renderResults() {
      const container = $("#batchIngestResults");
      if (!container) return;
      if (hasActiveSelectionInside(container)) {
        deferredResultsRender = true;
        return;
      }
      deferredResultsRender = false;
      batchIngestView?.renderResults?.(container, items);
    }

    function flushDeferredResultsRender() {
      const container = $("#batchIngestResults");
      if (!deferredResultsRender || !container || hasActiveSelectionInside(container)) return;
      renderResults();
    }

    function hasActiveSelectionInside(container) {
      const selection = global.getSelection?.();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
      const text = String(selection.getRangeAt(0).toString() || "").trim();
      if (!text) return false;
      return container.contains(selection.anchorNode) || container.contains(selection.focusNode);
    }

    function hasActiveMetrics(metrics = {}) {
      return (metrics.pending || 0) + (metrics.running || 0) > 0;
    }

    return {
      parseCompanyNames,
      processBatchIngestion,
      hydrateLastStatus,
      flushDeferredResultsRender
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiBatchIngestController = api;
})(typeof window !== "undefined" ? window : globalThis);
