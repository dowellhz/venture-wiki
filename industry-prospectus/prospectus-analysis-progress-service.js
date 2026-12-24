"use strict";

const PHASE_LABELS = {
  starting: "启动",
  research_plan: "研究规划",
  research_supervisor: "研究调度",
  search_web: "网页检索",
  research_notes: "证据整理",
  final_report: "报告成稿"
};

function createProspectusOdrProgressReporter({
  reportProgress = null,
  stage,
  stageIndex = 4,
  message,
  activity,
  monitorMeta = {},
  now = () => new Date().toISOString()
} = {}) {
  const startedAtMs = timestampMs(now());
  let latestHeartbeat = {};

  function heartbeat(value = {}) {
    latestHeartbeat = value;
    const progress = value.progress || {};
    const monitor = { ...buildOdrMonitor({
      activity,
      threadId: value.threadId,
      status: value.status,
      progress,
      elapsedSeconds: elapsedSeconds(startedAtMs, now())
    }), ...monitorMeta };
    reportProgress?.({
      stage,
      stageIndex,
      status: value.status === "report_ready" ? "success" : "running",
      message,
      detail: formatOdrDetail(monitor),
      monitor
    });
  }

  function complete({ reportLength = 0, sourceCount = 0, detail = "", completeMessage = "" } = {}) {
    const monitor = {
      ...buildOdrMonitor({
        activity,
        threadId: latestHeartbeat.threadId,
        status: "report_ready",
        progress: { ...(latestHeartbeat.progress || {}), phase: "final_report", reportChars: reportLength },
        elapsedSeconds: elapsedSeconds(startedAtMs, now())
      }),
      sourceCount: positiveNumber(sourceCount),
      ...monitorMeta
    };
    reportProgress?.({
      stage,
      stageIndex,
      status: "success",
      message: completeMessage || "Open Deep Research 阶段完成。",
      detail: detail || formatOdrDetail(monitor),
      monitor
    });
  }

  return { heartbeat, complete };
}

function createProspectusSearchProgressTracker({ reportProgress = null, totalQueries = 0 } = {}) {
  const counters = {
    totalQueries: positiveNumber(totalQueries),
    completedQueries: 0,
    successfulQueries: 0,
    failedQueries: 0,
    candidateSourceCount: 0,
    acceptedSourceCount: 0
  };

  function report(item = {}, { ok, candidateCount = 0, error = "" } = {}) {
    counters.completedQueries += 1;
    counters.candidateSourceCount += positiveNumber(candidateCount);
    if (ok) counters.successfulQueries += 1;
    else counters.failedQueries += 1;
    reportProgress?.({
      stage: "prospectus-agentic-search",
      stageIndex: 3,
      status: ok ? "running" : "warning",
      message: `外部补证已完成 ${counters.completedQueries}/${counters.totalQueries} 项。`,
      detail: `${item.section || item.lane || "补证"}${ok ? `返回 ${positiveNumber(candidateCount)} 条候选来源` : `失败：${String(error || "未知错误")}`}`,
      monitor: { kind: "prospectus", activity: "external_search", ...counters }
    });
  }

  function complete({ acceptedSourceCount = 0, rejectedSourceCount = 0 } = {}) {
    counters.acceptedSourceCount = positiveNumber(acceptedSourceCount);
    reportProgress?.({
      stage: "prospectus-agentic-search",
      stageIndex: 3,
      status: counters.failedQueries ? "warning" : "success",
      message: `招股书外部补证完成：保留 ${counters.acceptedSourceCount} 条可用来源。`,
      detail: `${counters.successfulQueries} 项成功，${counters.failedQueries} 项失败；实体过滤剔除 ${positiveNumber(rejectedSourceCount)} 条。`,
      monitor: { kind: "prospectus", activity: "external_search", ...counters, rejectedSourceCount: positiveNumber(rejectedSourceCount) }
    });
  }

  return { report, complete };
}

function buildDossierMonitor(dossier = {}) {
  const claims = Array.isArray(dossier.claims) ? dossier.claims : [];
  const evidence = Array.isArray(dossier.evidence) ? dossier.evidence : [];
  const externalInsights = Array.isArray(dossier.externalInsights) ? dossier.externalInsights : [];
  const artifacts = Array.isArray(dossier.technicalArtifacts) ? dossier.technicalArtifacts : [];
  const unresolved = Array.isArray(dossier.unresolvedQuestions) ? dossier.unresolvedQuestions : [];
  const mappings = Array.isArray(dossier.anonymousEntityMappings) ? dossier.anonymousEntityMappings : [];
  const facts = Array.isArray(dossier.facts) ? dossier.facts : [];
  const factDiagnostics = Array.isArray(dossier.factLedger?.diagnostics) ? dossier.factLedger.diagnostics : [];
  return {
    kind: "prospectus",
    activity: "evidence_dossier",
    claimCount: claims.length,
    verifiedClaimCount: claims.filter((item) => ["verified", "partially_verified"].includes(item?.status)).length,
    evidenceCount: evidence.length,
    acceptedExternalInsightCount: externalInsights.filter((item) => item?.accepted).length,
    attributedExternalInsightCount: externalInsights.filter((item) => item?.disclosureMode === "attributed").length,
    conclusionEligibleExternalInsightCount: externalInsights.filter((item) => item?.canSupportConclusion).length,
    tierABSourceCount: positiveNumber(dossier.coverage?.tierABSourceCount),
    technicalArtifactCount: artifacts.length,
    independentBenchmarkCount: positiveNumber(dossier.coverage?.independentBenchmarkCount),
    unresolvedQuestionCount: unresolved.length,
    claimCoverageRatio: boundedRatio(dossier.coverage?.claimCoverageRatio),
    anonymousMappingCount: mappings.length,
    verifiedAnonymousMappingCount: mappings.filter((item) => item?.status === "verified").length,
    verifiedFactCount: facts.filter((item) => item?.status === "verified").length,
    factLedgerDiagnosticCount: factDiagnostics.length,
    generationStatus: String(dossier.generation?.status || ""),
    method: String(dossier.generation?.method || "")
  };
}

function buildFactAuditMonitor(audit = {}) {
  const findings = Array.isArray(audit.findings) ? audit.findings : [];
  return {
    kind: "prospectus",
    activity: "fact_audit",
    checkedCount: Array.isArray(audit.checked) ? audit.checked.length : 0,
    findingCount: findings.length,
    blockingFindingCount: findings.filter((item) => ["critical", "high"].includes(item?.severity)).length,
    warningFindingCount: findings.filter((item) => ["medium", "low"].includes(item?.severity)).length,
    auditLaneCount: Array.isArray(audit.generation?.auditLanes) ? audit.generation.auditLanes.length : 0,
    targetFindingCount: positiveNumber(audit.generation?.targetFindingCount),
    hypothesisFindingCount: positiveNumber(audit.hypothesisWarningCount),
    method: String(audit.generation?.method || "")
  };
}

function buildOdrMonitor({ activity, threadId, status, progress = {}, elapsedSeconds: elapsed = 0 } = {}) {
  const phase = String(progress.phase || status || "starting");
  return {
    kind: "prospectus",
    activity,
    threadId: String(threadId || ""),
    phase,
    phaseLabel: PHASE_LABELS[phase] || phase,
    step: positiveNumber(progress.step),
    researchNotes: positiveNumber(progress.researchNotes),
    discoveredSources: positiveNumber(progress.discoveredSources),
    supervisorMessages: positiveNumber(progress.supervisorMessages),
    reportChars: positiveNumber(progress.reportChars),
    elapsedSeconds: positiveNumber(elapsed)
  };
}

function formatOdrDetail(monitor = {}) {
  const parts = [];
  if (monitor.threadId) parts.push(`thread ${monitor.threadId}`);
  if (monitor.phaseLabel) parts.push(`阶段：${monitor.phaseLabel}`);
  if (monitor.step) parts.push(`图步骤 ${monitor.step}`);
  if (monitor.researchNotes) parts.push(`研究笔记 ${monitor.researchNotes}`);
  if (monitor.discoveredSources) parts.push(`发现来源 ${monitor.discoveredSources}`);
  if (monitor.reportChars) parts.push(`报告 ${monitor.reportChars} 字`);
  parts.push(`耗时 ${formatDuration(monitor.elapsedSeconds)}`);
  return parts.join("；");
}

function elapsedSeconds(startedAtMs, current) {
  const currentMs = timestampMs(current);
  return Math.max(0, Math.round((currentMs - startedAtMs) / 1000));
}

function timestampMs(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function boundedRatio(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function formatDuration(seconds) {
  const value = positiveNumber(seconds);
  if (value < 60) return `${value} 秒`;
  const minutes = Math.floor(value / 60);
  return `${minutes} 分 ${value % 60} 秒`;
}

module.exports = {
  createProspectusOdrProgressReporter,
  createProspectusSearchProgressTracker,
  buildDossierMonitor,
  buildFactAuditMonitor,
  buildOdrMonitor,
  formatOdrDetail
};
