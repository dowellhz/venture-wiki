(function initWikiPersonDetailView(global) {
  function create(deps = {}) {
    const {
      escapeHtml = defaultEscapeHtml,
      renderLinkIcon = defaultRenderLinkIcon
    } = deps;

    return {
      compactPersonFactPeriod,
      localizePersonHistoryText,
      renderPersonHistoryPanel: (title, rows = []) => renderPersonHistoryPanel(title, rows, { escapeHtml, renderLinkIcon }),
      renderPersonHistoryRow: (row = {}) => renderPersonHistoryRow(row, { escapeHtml, renderLinkIcon })
    };
  }

  function compactPersonFactPeriod(value = {}) {
    if (value.startDate || value.endDate) {
      return [value.startDate, value.endDate || (value.isCurrent ? "至今" : "")].filter(Boolean).join(" - ");
    }
    return "";
  }

  function localizePersonHistoryText(value = "") {
    return String(value || "")
      .replace(/\bFounder\s*&\s*CEO\b/gi, "创始人兼 CEO")
      .replace(/\bCo-Founder\s*&\s*CEO\b/gi, "联合创始人兼 CEO")
      .replace(/\bPartner\b/gi, "合伙人")
      .replace(/\bResearch Intern\b/gi, "研究实习生")
      .replace(/\bApplied Scientist Intern\b/gi, "应用科学家实习生")
      .replace(/\bDoctor of Philosophy\s*-\s*PhD\b/gi, "博士")
      .replace(/\bPhD\b/g, "博士")
      .replace(/\bBachelor'?s degree\b/gi, "学士")
      .replace(/\bBachelor\b/gi, "本科")
      .replace(/\bComputer Science\b/gi, "计算机科学")
      .replace(/\bSoftware Engineering\b/gi, "软件工程")
      .replace(/\bInternship\b/gi, "实习")
      .replace(/\bPresent\b/gi, "至今")
      .replace(/\bFudan University\b/g, "复旦大学")
      .replace(/\bXidian University\b/g, "西安电子科技大学")
      .replace(/\bShanghai AI Laboratory\b/g, "上海人工智能实验室")
      .replace(/\bAlibaba Group\b/g, "阿里巴巴集团")
      .replace(/\bAmazon Web Services \(AWS\)\b/g, "亚马逊云科技（AWS）")
      .replace(/\bShanghai, China\b/g, "中国上海")
      .replace(/\bHangzhou, Zhejiang, China\b/g, "中国浙江杭州")
      .replace(/\bChina\b/g, "中国")
      .trim();
  }

  function renderPersonHistoryPanel(title, rows = [], deps = {}) {
    const { escapeHtml = defaultEscapeHtml, renderLinkIcon = defaultRenderLinkIcon } = deps;
    return `
      <div class="person-history-panel">
        <div class="section-subhead"><strong>${escapeHtml(title)}</strong></div>
        ${rows.length ? rows.map((row) => renderPersonHistoryRow(row, { escapeHtml, renderLinkIcon })).join("") : `<p class="muted-text">待补充</p>`}
      </div>
    `;
  }

  function renderPersonHistoryRow(row = {}, deps = {}) {
    const { escapeHtml = defaultEscapeHtml, renderLinkIcon = defaultRenderLinkIcon } = deps;
    const details = [row.period, row.location, row.employmentType].filter(Boolean).join(" · ");
    const description = String(row.description || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
    return `
      <div class="person-history-row">
        <div class="person-history-logo" aria-hidden="true">${escapeHtml(String(row.organization || "项").slice(0, 1))}</div>
        <div>
          <strong>${escapeHtml(row.role || row.organization || "经历")}</strong>
          ${row.role ? `<span>${escapeHtml(row.organization || "")}</span>` : ""}
          ${details ? `<em>${escapeHtml(details)}</em>` : ""}
          ${description.length ? `<p>${description.map(escapeHtml).join("<br>")}</p>` : ""}
          ${renderPersonHistorySource(row, { escapeHtml, renderLinkIcon })}
        </div>
      </div>
    `;
  }

  function renderPersonHistorySource(row = {}, deps = {}) {
    const { escapeHtml = defaultEscapeHtml, renderLinkIcon = defaultRenderLinkIcon } = deps;
    if (!row.sourceUrl) return "";
    const label = row.sourceName || "来源";
    return `<a class="person-history-source" href="${escapeHtml(row.sourceUrl)}" target="_blank" rel="noopener noreferrer">${renderLinkIcon(row.sourceUrl)}${escapeHtml(label)}</a>`;
  }

  function defaultRenderLinkIcon() {
    return `<span class="person-link-icon" aria-hidden="true">↗</span>`;
  }

  function defaultEscapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonDetailView = api;
})(typeof window !== "undefined" ? window : globalThis);
