(function initWikiReviewQualityView(global) {
  function renderDraftQuality(quality, escapeHtml) {
    if (!quality) return "";
    const findings = Array.isArray(quality.findings) ? quality.findings : [];
    const statusText = {
      ready: "可发布更新",
      review: "需要复核",
      blocked: "建议先修复"
    }[quality.status] || "需要复核";
    return `
      <div class="draft-quality ${quality.status || "review"}">
        <div class="draft-quality-head">
          <strong>草稿质量：${escapeHtml(statusText)}</strong>
          <div class="draft-quality-actions">
            <span>评分 ${Number(quality.score || 0)}</span>
            ${findings.some((finding) => isAutoFixableFinding(finding)) ? `<button class="ghost-button compact-button" type="button" data-draft-auto-fix>自动修复</button>` : ""}
          </div>
        </div>
        ${findings.length ? `
          <ul>
            ${findings.slice(0, 6).map((finding) => `
              <li class="${escapeHtml(finding.severity || "warn")}">
                <strong>${escapeHtml(finding.title || finding.category || "")}</strong>
                <span>${escapeHtml(finding.message || "")}</span>
              </li>
            `).join("")}
          </ul>
        ` : `<p class="muted">未发现明显格式、来源或结构问题。</p>`}
      </div>
    `;
  }

  function isAutoFixableFinding(finding) {
    return [
      "dirty_source_text",
      "company_intro_source_dump",
      "company_intro_label_prefix",
      "company_intro_inline_headings",
      "thin_company_intro",
      "thin_ceo_profile",
      "repeated_text"
    ].includes(finding?.category);
  }

  function qualityTagClass(quality) {
    if (quality.status === "ready") return "quality-ready";
    if (quality.status === "blocked") return "quality-blocked";
    return "quality-review";
  }

  const api = { renderDraftQuality, qualityTagClass };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiReviewQualityView = api;
})(typeof window !== "undefined" ? window : globalThis);
