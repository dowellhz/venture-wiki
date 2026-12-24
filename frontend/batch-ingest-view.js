(function initWikiBatchIngestView(global) {
  const STATUS_LABELS = {
    pending: "待处理",
    running: "入库中",
    succeeded: "成功",
    failed: "失败"
  };

  function create(deps = {}) {
    const {
      escapeHtml = (value) => String(value || "")
    } = deps;

    function renderResults(container, items = []) {
      if (!container) return;
      const visibleItems = items.filter(shouldRenderItem);
      container.hidden = !visibleItems.length;
      container.innerHTML = visibleItems.map(renderRow).join("");
    }

    function renderRow(item) {
      const action = item.status === "succeeded" && item.entryId
        ? `<button class="ghost-button compact-button" type="button" data-batch-entry="${escapeHtml(item.entryId)}">查看</button>`
        : "";
      return `
        <div class="batch-ingest-row" data-status="${escapeHtml(item.status)}">
          <strong>${escapeHtml(item.name)}</strong>
          <span class="muted">${escapeHtml(statusLabel(item.status))}：${escapeHtml(item.message || "")}</span>
          ${action}
        </div>
      `;
    }

    function statusLabel(status) {
      return STATUS_LABELS[status] || "未知";
    }

    function shouldRenderItem(item) {
      return item.status !== "succeeded";
    }

    return {
      renderResults,
      renderRow,
      statusLabel,
      shouldRenderItem
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiBatchIngestView = api;
})(typeof window !== "undefined" ? window : globalThis);
