(function initWikiAppDashboardView(global) {
  function create(deps = {}) {
    const {
      $ = () => null,
      apiBase = "",
      appViewModel,
      adminViewModel,
      isCurrentUserAdmin = () => false,
      navIcon = () => "",
      escapeHtml = (value) => String(value || ""),
      formatTokenCount = (value) => String(value || "")
    } = deps;

    function renderBackendStatus() {
      const status = $("#backendStatus");
      if (!status) return;
      if (!apiBase) {
        status.textContent = "本地模式";
        status.title = "直接打开 HTML，数据保存到浏览器 localStorage";
        return;
      }
      const backendAvailable = appViewModel.getBackendAvailable();
      status.textContent = backendAvailable ? "后端已连接" : "后端未连接";
      status.title = backendAvailable ? "状态会写入 data/state.json" : "后端接口不可用，回退到 localStorage";
    }

    function renderMetrics() {
      const metrics = appViewModel.getMetrics();
      $("#metricEntries").textContent = metrics.entries;
      $("#metricDrafts").textContent = metrics.drafts;
      $("#metricSources").textContent = metrics.sources;
      $("#metricVersions").textContent = metrics.versions;
    }

    function renderTypeFilters() {
      const filters = appViewModel.getTypeFilters();
      const primary = filters.filter((item) => item.type === "公司");
      const secondary = filters.filter((item) => item.type !== "公司");
      const primaryContainer = $("#typeFilters");
      const secondaryContainer = $("#secondaryTypeFilters");
      if (!secondaryContainer) {
        reconcileTypeFilterButtons(primaryContainer, filters);
        return;
      }
      reconcileTypeFilterButtons(primaryContainer, primary);
      reconcileTypeFilterButtons(secondaryContainer, secondary);
    }

    function reconcileTypeFilterButtons(container, filters = []) {
      if (!container) return;
      const currentButtons = Array.from(container.querySelectorAll?.(".filter-chip[data-type]") || []);
      const sameButtons = currentButtons.length === filters.length
        && currentButtons.every((button, index) => button.dataset.type === filters[index]?.type);
      if (!sameButtons) {
        const activeElement = global.document?.activeElement;
        const focusedType = activeElement && container.contains?.(activeElement)
          ? String(activeElement.dataset?.type || "")
          : "";
        container.innerHTML = renderTypeFilterButtons(filters);
        if (focusedType) {
          const focusedButton = Array.from(container.querySelectorAll?.(".filter-chip[data-type]") || [])
            .find((button) => button.dataset.type === focusedType);
          try {
            focusedButton?.focus?.({ preventScroll: true });
          } catch {
            focusedButton?.focus?.();
          }
        }
        return;
      }
      currentButtons.forEach((button, index) => updateTypeFilterButton(button, filters[index]));
    }

    function updateTypeFilterButton(button, filter = {}) {
      button.classList.toggle("active", Boolean(filter.active));
      button.setAttribute("aria-current", filter.active ? "page" : "false");
      const count = button.querySelector("strong");
      if (count) count.textContent = String(filter.count ?? "");
    }

    function renderTypeFilterButtons(filters = []) {
      return filters.map(({ type, count, active }) => `
        <button class="filter-chip ${active ? "active" : ""}" type="button" data-type="${type}" aria-current="${active ? "page" : "false"}">
          ${navIcon(type)}
          <span>${type}</span>
          <strong>${count}</strong>
        </button>
      `).join("");
    }

    function renderWatchList() {
      const watched = appViewModel.getWatchEntries();
      $("#watchList").innerHTML = watched.length ? watched.map((entry) => `
        <button class="watch-item" type="button" data-entry="${entry.id}">
          <span>${entry.title}</span><strong>${entry.type}</strong>
        </button>
      `).join("") : `<div class="empty">暂无重点监控条目</div>`;
    }

    function renderTokenUsage() {
      const container = $("#tokenUsageSummary");
      if (!container) return;
      const section = container.closest?.(".token-usage-section") || container;
      section.hidden = !isCurrentUserAdmin();
      if (section.hidden) {
        container.innerHTML = "";
        return;
      }
      const tokenUsage = adminViewModel.getTokenUsage();
      const today = tokenUsage?.todayTotal || {};
      const total = tokenUsage?.total || {};
      const grandTotal = tokenUsage?.grandTotal || total;
      const byType = Array.isArray(tokenUsage?.byType)
        ? tokenUsage.byType.filter((item) => Number(item?.totalTokens || 0) > 0)
        : [];
      const byTypeGrandTotal = Array.isArray(tokenUsage?.byTypeGrandTotal)
        ? tokenUsage.byTypeGrandTotal.filter((item) => Number(item?.totalTokens || 0) > 0)
        : [];
      const byTypeRows = mergeTokenUsageTypeRows(byType, byTypeGrandTotal);
      if (!total.totalTokens && !grandTotal.totalTokens) {
        container.innerHTML = `<div class="token-usage-empty">暂无记录</div>`;
        return;
      }
      container.innerHTML = `
        <div class="token-usage-totals">
          <div>
            <span>今日</span>
            <strong>${formatTokenCount(today.totalTokens || 0)}</strong>
          </div>
          <div>
            <span>7天</span>
            <strong>${formatTokenCount(total.totalTokens || 0)}</strong>
          </div>
          <div>
            <span>历史累计</span>
            <strong>${formatTokenCount(grandTotal.totalTokens || 0)}</strong>
          </div>
        </div>
        <div class="token-usage-types">
          <div class="token-usage-type-head">
            <span>分类</span>
            <span>7天</span>
            <span>累计</span>
          </div>
          ${byTypeRows.map((item) => `
            <div class="token-usage-row">
              <span>${escapeHtml(item.type || "其他")}</span>
              <strong>${formatTokenCount(item.totalTokens || 0)}</strong>
              <strong>${formatTokenCount(item.grandTotalTokens || 0)}</strong>
            </div>
          `).join("") || `<div class="token-usage-empty">暂无分类</div>`}
        </div>
      `;
    }

    function mergeTokenUsageTypeRows(byType = [], byTypeGrandTotal = []) {
      const rows = new Map();
      for (const item of byTypeGrandTotal) {
        const type = item?.type || "其他";
        rows.set(type, {
          type,
          totalTokens: 0,
          grandTotalTokens: Number(item?.totalTokens || 0)
        });
      }
      for (const item of byType) {
        const type = item?.type || "其他";
        const row = rows.get(type) || { type, totalTokens: 0, grandTotalTokens: 0 };
        row.totalTokens = Number(item?.totalTokens || 0);
        rows.set(type, row);
      }
      return Array.from(rows.values()).filter((item) => (
        Number(item.totalTokens || 0) > 0 || Number(item.grandTotalTokens || 0) > 0
      ));
    }

    return {
      renderBackendStatus,
      renderMetrics,
      renderTypeFilters,
      renderWatchList,
      renderTokenUsage
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppDashboardView = api;
})(typeof window !== "undefined" ? window : globalThis);
