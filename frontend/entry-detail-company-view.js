(function initWikiEntryDetailCompanyView(global) {
  function create(deps = {}) {
    const {
      escapeHtml = (value) => String(value || ""),
      formatRichText = (value) => String(value || ""),
      entryDetailViewModel = null,
      entryReferenceCode = null,
      sourceReferenceCode = null,
      sourceRowAnchor = null
    } = deps;

    function renderCompanyEvidenceSection(entry) {
      if (!entryDetailViewModel) return "";
      const overview = entryDetailViewModel.getCompanyEvidenceOverview?.(entry);
      const fields = overview?.fields || [];
      const hasEvidence = fields.length;
      if (!hasEvidence) return "";
      const entryCode = entryReferenceCode?.(entry);
      return `
        <details class="wiki-section company-evidence-section" id="entry-company-evidence">
          <summary class="company-evidence-toggle">
            <span class="company-evidence-title">证据与关系</span>
            <span class="company-evidence-toggle-label" aria-hidden="true"></span>
          </summary>
          <div class="company-evidence-body">
            ${renderCompanyEvidenceSummary(overview)}
            ${fields.length ? `
              <div class="company-evidence-grid">
                ${fields.map((field) => renderCompanyEvidenceField(entry, field, entryCode)).join("")}
              </div>
            ` : ""}
          </div>
        </details>
      `;
    }

    function renderCompanyEvidenceSummary(overview = {}) {
      const metrics = overview.metrics || {};
      const gaps = overview.gaps || [];
      const modeLabel = overview.mode === "saved" ? "已保存证据" : "历史推导";
      return `
        <div class="company-evidence-summary">
          <span class="evidence-mode ${escapeHtml(overview.mode || "derived")}">${escapeHtml(modeLabel)}</span>
          <span>字段 ${escapeHtml((overview.fields || []).length)}</span>
          <span>来源 ${escapeHtml(metrics.sourceCount || 0)}</span>
          <span class="${metrics.pendingCount ? "warning" : ""}">待核验 ${escapeHtml(metrics.pendingCount || 0)}</span>
          <span class="${metrics.weakCount ? "danger" : ""}">证据不足 ${escapeHtml(metrics.weakCount || 0)}</span>
          <span class="${metrics.conflictCount ? "danger" : ""}">冲突 ${escapeHtml(metrics.conflictCount || 0)}</span>
        </div>
        ${gaps.length ? `
          <div class="company-evidence-gaps">
            ${gaps.slice(0, 6).map((gap) => `<span class="${escapeHtml(gap.status || "")}" title="${escapeHtml(gap.reason || "")}">${escapeHtml(gap.field)}：${escapeHtml(gap.reason)}</span>`).join("")}
          </div>
        ` : ""}
      `;
    }

    function renderCompanyEvidenceField(entry, field = {}, entryCode) {
      const statusLabel = {
        verified: "多来源",
        single: "单来源",
        pending: "待核验",
        weak: "证据不足",
        conflict: "冲突"
      }[field.status] || "待核验";
      const rows = Array.isArray(field.sourceRows) ? field.sourceRows : (Array.isArray(field.rows) ? field.rows : []);
      return `
        <article class="company-evidence-card ${escapeHtml(field.status || "")}">
          <div class="company-evidence-card-head">
            <strong>${escapeHtml(field.label || "字段")}</strong>
            <span>${escapeHtml(statusLabel)}</span>
          </div>
          <p class="company-evidence-reason">${escapeHtml(field.reason || "")}</p>
          ${rows.length ? `
            <div class="company-evidence-sources">
              ${rows.map((row) => renderEvidenceSourceLink(entry, row, entryCode)).join("")}
            </div>
          ` : `<em>暂无可匹配来源</em>`}
        </article>
      `;
    }

    function renderEvidenceSourceLink(entry, row = {}, entryCode) {
      const code = typeof sourceReferenceCode === "function"
        ? sourceReferenceCode(entry, row.source, row.ref, entryCode)
        : row.ref?.sourceRef || row.source?.id || "";
      return code
        ? `<a href="#${escapeHtml(sourceRowAnchorForEvidence(code))}" title="来源 ${escapeHtml(code)}">${escapeHtml(code)}</a>`
        : "<span>未编号来源</span>";
    }

    function sourceRowAnchorForEvidence(code) {
      if (typeof sourceRowAnchor === "function") return sourceRowAnchor(code);
      return `source-${String(code || "").replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    }

    function renderEntryTimelineSection(entry) {
      return `<section class="wiki-section" id="entry-timeline">
        <h3>时间线</h3>
        <div class="timeline">
          ${(entry.timeline || []).map((item) => `<div class="timeline-item"><time>${escapeHtml(item.date)}</time><div class="rich-text compact-rich-text">${formatRichText(item.text)}</div></div>`).join("")}
        </div>
      </section>`;
    }

    function replaceDeferredEntrySection(documentRef, entry, section, html) {
      const placeholders = Array.from(documentRef?.querySelectorAll?.(`[data-deferred-entry-section="${section}"]`) || []);
      const placeholder = placeholders.find((node) => node?.dataset?.entryId === entry.id);
      if (!placeholder) return false;
      placeholder.outerHTML = html;
      return true;
    }

    function escapeJsonForHtml(value) {
      return JSON.stringify(value || {})
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026");
    }

    return {
      renderCompanyEvidenceSection,
      renderEntryTimelineSection,
      replaceDeferredEntrySection,
      escapeJsonForHtml
    };
  }

  global.WikiEntryDetailCompanyView = { create };
})(window);
