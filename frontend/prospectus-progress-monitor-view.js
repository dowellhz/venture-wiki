(function initWikiProspectusProgressMonitorView(global) {
  function compactTimeline(events = []) {
    const byActivity = new Map();
    for (const event of events) {
      const key = event.monitor?.activity || event.stage || "prospectus";
      byActivity.set(key, event);
    }
    return Array.from(byActivity.values()).slice(-8);
  }

  function renderSummary(events = [], escapeHtml) {
    const monitors = new Map();
    for (const event of events) {
      const monitor = event?.monitor;
      if (monitor?.activity) monitors.set(monitor.activity, monitor);
    }
    const latest = events.at(-1)?.monitor || {};
    const search = monitors.get("external_search") || {};
    const dossier = monitors.get("evidence_dossier") || {};
    const audit = monitors.get("fact_audit") || {};
    const quality = monitors.get("quality_gate") || {};
    const repair = monitors.get("analysis_repair") || {};
    const tags = buildSummaryTags({ latest, search, dossier, audit, quality, repair });
    if (!tags.length) return "";
    return `<div class="prospectus-monitor-metrics">${tags.map((tag) => `<span>${escapeHtml(tag)}</span>`).join("")}</div>`;
  }

  function buildSummaryTags({ latest, search, dossier, audit, quality, repair }) {
    const tags = [];
    if (latest.phaseLabel) tags.push(`当前：${latest.phaseLabel}`);
    if (Number(search.totalQueries) > 0) tags.push(`补证：${Number(search.completedQueries || 0)}/${Number(search.totalQueries)}，可用 ${Number(search.acceptedSourceCount || 0)}`);
    if (Number(dossier.claimCount) > 0 || Number(dossier.evidenceCount) > 0) tags.push(`证据：${Number(dossier.claimCount || 0)} 项主张 / ${Number(dossier.evidenceCount || 0)} 条证据`);
    if (Number(dossier.anonymousMappingCount) > 0) tags.push(`匿名映射：${Number(dossier.verifiedAnonymousMappingCount || 0)}/${Number(dossier.anonymousMappingCount)} 已核验`);
    if (dossier.generationStatus === "degraded" || dossier.degraded) tags.push("证据档案：降级（阻断）");
    if (Number(audit.checkedCount) > 0 || Number(audit.findingCount) > 0) tags.push(`事实审计：${Number(audit.findingCount || 0)} 项发现 / ${Number(audit.blockingFindingCount || 0)} 项阻断`);
    if (audit.method === "structured_json_model" || dossier.method === "structured_json_model") tags.push("结构化步骤：JSON 模型");
    if (Number(repair.repairAttempt) > 0 || Number(quality.repairAttempt) > 0) tags.push(`修复轮次：${Math.max(Number(repair.repairAttempt || 0), Number(quality.repairAttempt || 0))}`);
    if (Number(latest.researchNotes) > 0) tags.push(`研究笔记：${Number(latest.researchNotes)}`);
    if (Number(latest.discoveredSources) > 0) tags.push(`ODR 来源：${Number(latest.discoveredSources)}`);
    if (Number(latest.elapsedSeconds) > 0) tags.push(`本阶段：${formatDuration(latest.elapsedSeconds)}`);
    return tags;
  }

  function formatDuration(value) {
    const seconds = Math.max(0, Math.round(Number(value) || 0));
    if (seconds < 60) return `${seconds} 秒`;
    return `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
  }

  const api = { compactTimeline, renderSummary };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiProspectusProgressMonitorView = api;
})(typeof window !== "undefined" ? window : globalThis);
