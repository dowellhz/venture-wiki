(function initWikiSourceProcessingTraceView(global) {
  function render(attempts = [], options = {}) {
    const {
      escapeHtml = (value) => String(value || ""),
      formatTime = (value) => String(value || ""),
      retryAttributes = () => ""
    } = options;
    const rows = Array.isArray(attempts) ? attempts : [];
    if (!rows.length) return "";
    return `
      <details class="source-processing-trace">
        <summary>来源处理记录 <span>${rows.length}</span></summary>
        <div class="source-processing-trace-list">
          ${rows.map((attempt) => renderAttempt(attempt, { escapeHtml, formatTime, retryAttributes })).join("")}
        </div>
      </details>
    `;
  }

  function renderAttempt(attempt = {}, { escapeHtml, formatTime, retryAttributes }) {
    const fields = Array.isArray(attempt.fieldMappings) ? attempt.fieldMappings : [];
    const retryable = ["failed", "rejected"].includes(String(attempt.status || ""));
    const reason = attempt.error || statusReason(attempt);
    return `
      <div class="source-processing-trace-item" data-source-processing-status="${escapeHtml(attempt.status || "pending")}">
        <div>
          <strong>${escapeHtml(statusLabel(attempt.status))}</strong>
          <a href="${escapeHtml(attempt.url)}" target="_blank" rel="noreferrer">${escapeHtml(shortUrl(attempt.url))}</a>
          ${attempt.attemptNo > 1 ? `<em>尝试 ${escapeHtml(attempt.attemptNo)} 次</em>` : ""}
        </div>
        ${fields.length ? `<p>采用字段：${fields.map((item) => escapeHtml(item.label || item.field)).join("、")}</p>` : ""}
        ${attempt.lineage?.translatedFrom ? `<p>译文保留原始来源：${escapeHtml(shortUrl(attempt.lineage.originalUrl || attempt.lineage.translatedFrom))}</p>` : ""}
        ${reason ? `<p>${escapeHtml(reason)}</p>` : ""}
        <small>${escapeHtml(formatTime(attempt.updatedAt || attempt.createdAt || ""))}</small>
        ${retryable ? `<button class="ghost-button compact-button" type="button" ${retryAttributes(attempt)}>重试</button>` : ""}
      </div>
    `;
  }

  function statusLabel(status = "") {
    return {
      accepted: "已采用",
      fetched: "已读取",
      rejected: "未采用",
      failed: "读取失败",
      pending: "处理中"
    }[status] || "处理中";
  }

  function statusReason(attempt = {}) {
    if (attempt.status === "accepted" && !attempt.fieldMappings?.length) return "来源已进入档案材料，暂无明确字段映射。";
    if (attempt.status === "rejected") return "来源与当前主体不匹配或内容已存在。";
    return "";
  }

  function shortUrl(value = "") {
    try {
      const url = new URL(String(value || ""));
      return `${url.hostname}${url.pathname === "/" ? "" : url.pathname}`.slice(0, 64);
    } catch {
      return String(value || "").slice(0, 64);
    }
  }

  const api = { render, statusLabel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiSourceProcessingTraceView = api;
})(typeof window !== "undefined" ? window : globalThis);
