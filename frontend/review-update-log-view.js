(function initWikiReviewUpdateLogView(global) {
  function renderUpdateLog({ $, auditEvents = [], lintExecutions = [], escapeHtml }) {
    const container = $("#updateLog");
    if (!container) return;
    const rows = buildUpdateLogRows(auditEvents, lintExecutions).slice(0, 12);
    container.innerHTML = rows.length ? rows.map((row) => [
      `<div class="update-log-row ${escapeHtml(row.level || "")}">`,
      "<div>",
      `<strong>${escapeHtml(row.title)}</strong>`,
      `<p>${escapeHtml(row.detail)}</p>`,
      "</div>",
      `<span>${escapeHtml(formatUpdateLogTime(row.at))}</span>`,
      "</div>"
    ].join("")).join("") : `<div class="empty">暂无 AI 修正记录</div>`;
  }

  function buildUpdateLogRows(auditEvents = [], lintExecutions = []) {
    const auditRows = auditEvents.filter((event) => isUpdateAuditEvent(event.type)).map(updateAuditRow).filter(Boolean);
    const executionRows = lintExecutions.filter((execution) => execution.status || execution.category).map((execution) => ({
      at: execution.finishedAt || execution.startedAt || "",
      title: execution.status === "failed" ? "AI 修正失败" : "AI 自动修正",
      detail: [lintCategoryLabel(execution.category), execution.candidateLabel || execution.candidateKind || execution.candidateId, execution.errorType ? `失败类型：${execution.errorType}` : ""].filter(Boolean).join(" · "),
      level: execution.status === "failed" ? "error" : "success"
    }));
    return [...auditRows, ...executionRows].filter((row) => row.at || row.detail).sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
  }

  function isUpdateAuditEvent(type) {
    return ["draft.auto_fix", "draft.approve", "wiki.lint.run", "wiki.lint.skip", "wiki.lint.apply", "wiki.lint.apply.failure", "model.deepseek.success", "materials.ingest"].includes(type);
  }

  function updateAuditRow(event) {
    const detail = event.detail || {};
    if (event.type === "draft.auto_fix") return { at: event.at, title: "AI 自动修复草稿", detail: `「${detail.title || ""}」修复：${(detail.fixed || []).join("、") || "格式/结构"}；质量 ${detail.qualityScore ?? ""}`, level: "success" };
    if (event.type === "draft.approve") return { at: event.at, title: detail.autoApproved ? "AI 自动发布更新" : "人工发布更新", detail: `「${detail.title || ""}」来源 ${detail.sourceIds?.length || 0} 个${detail.bypassQualityGate ? " · 已跳过人工质量门" : ""}`, level: detail.autoApproved ? "success" : "" };
    if (event.type === "wiki.lint.run") return { at: event.at, title: "AI 清洗检查", detail: `待处理 ${detail.open || 0} · 已收敛 ${detail.resolved || 0} · 自动成功 ${detail.autoApplySucceeded || 0} · 失败 ${detail.autoApplyFailed || 0}`, level: (detail.autoApplyFailed || 0) > 0 ? "warn" : "success" };
    if (event.type === "wiki.lint.skip") return { at: event.at, title: "AI 清洗复检跳过", detail: `内容未变化；健康分 ${detail.healthScore || 100}`, level: "" };
    if (event.type === "wiki.lint.apply") return { at: event.at, title: "AI 应用修正", detail: `${lintCategoryLabel(detail.category)} · ${detail.status || ""}`, level: "success" };
    if (event.type === "wiki.lint.apply.failure") return { at: event.at, title: "AI 修正失败", detail: `${lintCategoryLabel(detail.category)} · ${detail.reason || ""}`, level: "error" };
    if (event.type === "model.deepseek.success") return { at: event.at, title: "DeepSeek 结构化处理", detail: `文件「${detail.file || ""}」· ${detail.model || ""}`, level: "success" };
    if (event.type === "materials.ingest") return { at: event.at, title: "资料更新入库", detail: `渠道 ${detail.channel || ""} · 新增 ${detail.addedDrafts || 0} 个更新 · ${(detail.files || []).join("、")}`, level: "" };
    return null;
  }

  function formatUpdateLogTime(value) {
    if (!value) return "";
    return global.WikiDateUtils?.formatDisplayTimestamp(value) || String(value || "");
  }

  function lintCategoryLabel(category) {
    return {
      missing_source: "缺少来源", source_without_body: "来源无正文", dirty_source_text: "来源正文清洗", citation_missing: "补充引用", citation_unverified: "校验引用", company_intro_source_dump: "公司介绍重写", thin_company_intro: "公司介绍补全", thin_ceo_profile: "CEO 信息补全", stale_pending_source: "过期来源处理", company_field_gap: "公司字段补全", stale_claim: "过时表述处理", cross_page_contradiction: "事实冲突检查", missing_xref: "关系补全", orphan_entry: "孤立条目检查"
    }[category] || category || "";
  }

  const api = { renderUpdateLog, buildUpdateLogRows, lintCategoryLabel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiReviewUpdateLogView = api;
})(typeof window !== "undefined" ? window : globalThis);
