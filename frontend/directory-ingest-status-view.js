(function initWikiDirectoryIngestStatusView(global) {
  function renderDirectoryIngestStatuses(statuses = [], escapeHtml = defaultEscapeHtml, options = {}) {
    const items = Array.isArray(statuses) ? statuses.filter(Boolean) : (statuses ? [statuses] : []);
    if (!items.length) return "";
    const running = items.some((item) => item.status === "running");
    const state = running ? "分析中" : "排队中";
    const tone = running ? "running" : "queued";
    const label = buildStatusLabel(items, state, options);
    const unnamedItemLabel = options.unnamedItemLabel || "未命名企业";
    const detailTitle = items.map((item) => `${item.entryName || unnamedItemLabel}：${item.message || (item.status === "queued" ? "排队中" : "分析中")}`).join("\n");
    if (items.length === 1) {
      return renderStatusPill({ label, tone, title: detailTitle, escapeHtml });
    }
    return `
      <details class="directory-job-status-group">
        <summary class="directory-job-status ${escapeHtml(tone)}" title="${escapeHtml(detailTitle)}">
          <span class="directory-job-status-dot" aria-hidden="true"></span>
          <span>${escapeHtml(label)}</span>
        </summary>
        <div class="directory-job-status-menu" role="list" aria-label="${escapeHtml(options.menuAriaLabel || "正在入库的企业")}">
          ${items.map((item) => `
            <div class="directory-job-status-item" role="listitem">
              <strong>${escapeHtml(item.entryName || unnamedItemLabel)}</strong>
              <span>${escapeHtml(item.status === "queued" ? "排队中" : "分析中")}</span>
              ${item.message ? `<em>${escapeHtml(item.message)}</em>` : ""}
            </div>
          `).join("")}
        </div>
      </details>
    `;
  }

  function buildStatusLabel(items = [], state = "分析中", options = {}) {
    const names = items.map((item) => String(item.entryName || "").trim()).filter(Boolean);
    if (options.forceCountLabel || !names.length) {
      return `${items.length} ${options.countNoun || "家企业"}${state}`;
    }
    if (items.length === 1) return `「${names[0]}」${state}`;
    if (items.length <= 3 && names.length === items.length) return `${names.map((name) => `「${name}」`).join("")}${state}`;
    return `「${names[0]}」等 ${items.length} ${options.summaryNoun || "家"}${state}`;
  }

  function renderStatusPill({ label, tone, title, escapeHtml }) {
    return `
      <span class="directory-job-status ${escapeHtml(tone)}" title="${escapeHtml(title)}">
        <span class="directory-job-status-dot" aria-hidden="true"></span>
        <span>${escapeHtml(label)}</span>
      </span>
    `;
  }

  function defaultEscapeHtml(value = "") {
    return String(value || "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;"
    })[char]);
  }

  const api = { buildStatusLabel, renderDirectoryIngestStatuses };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiDirectoryIngestStatusView = api;
})(typeof window !== "undefined" ? window : globalThis);
