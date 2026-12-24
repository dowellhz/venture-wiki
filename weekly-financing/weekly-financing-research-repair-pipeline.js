"use strict";

const {
  inspectWeeklyResearchReport,
  normalizeWeeklyResearchReportHeadings
} = require("./weekly-financing-research-quality.js");
const { mergeResearchContentIssues } = require("./weekly-financing-research-content-quality.js");
const {
  collectWeeklyFinancingEntityIsolations,
  isolateWeeklyFinancingDigest,
  filterIsolatedResearchSources,
  reportContainsIsolatedEntity
} = require("./weekly-financing-entity-isolation-service.js");
const { looksSeverelyTruncated } = require("./weekly-financing-research-decision.js");

async function repairAiReport({
  reportRepairService = null,
  aiReportRepairService = null,
  aiResearchAuditService,
  digest,
  report,
  sources,
  quality,
  factAudit,
  isolatedEntities,
  signal,
  executionContext = null,
  onStage
}) {
  const repairService = reportRepairService || aiReportRepairService;
  let current = { report, sources, quality, factAudit, isolatedEntities, repair: null, repairError: "" };
  if (!repairService?.isEnabled?.()) {
    await emitStage(onStage, "repair.unavailable", { retainedRawReport: true });
    return { ...current, repairError: "周报定点改写模型不可用；已保留真实研究稿" };
  }

  const maxRounds = resolveRepairRoundLimit(current);
  for (let round = 1; round <= maxRounds; round += 1) {
    const repaired = await runRepairRound({
      round,
      current,
      digest,
      reportRepairService: repairService,
      aiResearchAuditService,
      signal,
      executionContext,
      onStage
    });
    if (repaired.stop) return repaired.current;
    current = repaired.current;
    if (!hasRemainingRepairProblems(current)) break;
  }
  return current;
}

async function runRepairRound({
  round,
  current,
  digest,
  reportRepairService,
  aiResearchAuditService,
  signal,
  executionContext,
  onStage
}) {
  const isolatedDigest = isolateWeeklyFinancingDigest(
    digest,
    collectDigestEvents(digest),
    current.isolatedEntities
  ).digest;
  const repair = reportRepairService.repairReport || reportRepairService.repairAiReport;
  if (typeof repair !== "function") {
    return failedRepairRound({ current, repaired: null, round, onStage });
  }
  const modelContext = { ...(executionContext || {}), signal: executionContext?.signal || signal };
  const repaired = await repair.call(reportRepairService, {
    digest: isolatedDigest,
    report: current.report,
    sources: filterIsolatedResearchSources(current.sources, current.isolatedEntities),
    quality: current.quality,
    factAudit: current.factAudit,
    isolatedEntities: current.isolatedEntities
  }, modelContext);
  if (!repaired?.ok) return failedRepairRound({ current, repaired, round, onStage });

  const candidateReport = normalizeWeeklyResearchReportHeadings(String(repaired.report || "").trim());
  const candidateQuality = inspectWeeklyResearchReport(candidateReport, {
    variant: digest?.variant,
    region: digest?.region
  });
  if (!isUsableRepair(candidateReport, candidateQuality)) {
    await emitStage(onStage, "repair.rejected", {
      round,
      reason: "定点改写结果严重不完整",
      reportLength: candidateReport.length,
      retainedPreviousReport: true
    });
    return {
      stop: true,
      current: { ...current, repairError: "周报定点改写结果严重不完整；已保留上一版真实研究稿" }
    };
  }
  const candidateSources = filterIsolatedResearchSources(Array.isArray(repaired.sources) && repaired.sources.length
    ? repaired.sources
    : current.sources, current.isolatedEntities);
  const auditReport = aiResearchAuditService.auditReport || aiResearchAuditService.auditAiReport;
  if (typeof auditReport !== "function") {
    return failedRepairRound({ current, repaired: null, round, onStage });
  }
  let candidateAudit = await auditReport.call(aiResearchAuditService, {
    digest: isolatedDigest,
    report: candidateReport,
    sources: candidateSources
  }, modelContext);
  candidateAudit = mergeResearchContentIssues(candidateAudit, candidateReport);
  if (repairRegressesQuality(current, candidateAudit)) {
    await emitStage(onStage, "repair.rejected", {
      round,
      reason: "定点改写未减少问题或引入新的质量问题",
      reportLength: candidateReport.length,
      retainedPreviousReport: true
    });
    return {
      stop: true,
      current: { ...current, repairError: "周报定点改写未改善质量；已保留上一版真实研究稿" }
    };
  }
  const nextIsolatedEntities = mergeEntityIsolations(
    current.isolatedEntities,
    collectWeeklyFinancingEntityIsolations(collectDigestEvents(digest), candidateAudit?.blockingIssues, {
      includeFundingConflicts: true
    })
  );
  await emitStage(onStage, "repair.completed", {
    round,
    reportLength: candidateReport.length,
    blockingIssueCount: candidateAudit?.blockingIssues?.length || 0,
    contentIssueCount: candidateAudit?.contentIssues?.length || 0,
    isolatedEntityCount: nextIsolatedEntities.length
  });
  return {
    stop: Boolean(candidateAudit?.auditUnavailable),
    current: {
      report: candidateReport,
      sources: candidateSources,
      quality: candidateQuality,
      factAudit: candidateAudit,
      isolatedEntities: nextIsolatedEntities,
      repair: repaired,
      repairError: candidateAudit?.auditUnavailable
        ? "AI 周报修复后事实复审不可用；已保留修复稿等待自动重试或人工审核"
        : ""
    }
  };
}

async function failedRepairRound({ current, repaired, round, onStage }) {
  const reason = repaired?.error || "周报定点改写失败";
  await emitStage(onStage, "repair.failed", { round, reason, retainedPreviousReport: true });
  return {
    stop: true,
    current: { ...current, repairError: `${reason}；已保留真实研究稿` }
  };
}

function hasRemainingRepairProblems(current = {}) {
  return Boolean(reportContainsIsolatedEntity(current.report, current.isolatedEntities))
    || !current.quality?.ok
    || (current.factAudit?.blockingIssues || []).length > 0
    || (current.factAudit?.contentIssues || []).length > 0
    || current.factAudit?.insightQuality?.needsEnhancement === true;
}

function resolveRepairRoundLimit(current = {}) {
  const ordinaryRepairNeeded = Boolean(reportContainsIsolatedEntity(current.report, current.isolatedEntities))
    || !current.quality?.ok
    || (current.factAudit?.blockingIssues || []).length > 0
    || (current.factAudit?.contentIssues || []).length > 0;
  return ordinaryRepairNeeded ? 3 : 1;
}

function isUsableRepair(report = "", quality = {}) {
  return Boolean(report)
    && !looksSeverelyTruncated(report)
    && quality.ok;
}

function repairRegressesQuality(current = {}, candidateAudit = {}) {
  const currentBlockers = current.factAudit?.blockingIssues?.length || 0;
  const candidateBlockers = candidateAudit?.blockingIssues?.length || 0;
  if (candidateBlockers > currentBlockers) return true;
  if (!current.quality?.ok || currentBlockers > 0) return false;

  const currentContentIssues = current.factAudit?.contentIssues?.length || 0;
  const candidateContentIssues = candidateAudit?.contentIssues?.length || 0;
  if (candidateContentIssues > currentContentIssues) return true;
  return current.factAudit?.insightQuality?.needsEnhancement !== true
    && candidateAudit?.insightQuality?.needsEnhancement === true;
}

function collectDigestEvents(digest = {}) {
  return [...(digest.cnEvents || []), ...(digest.overseasEvents || [])];
}

function mergeEntityIsolations(...groups) {
  const values = groups.flatMap((group) => Array.isArray(group) ? group : []);
  return values.filter((item, index) => (
    item?.identity && values.findIndex((candidate) => candidate?.identity === item.identity) === index
  ));
}

async function emitStage(handler, stage, details = {}) {
  if (typeof handler !== "function") return;
  await Promise.resolve(handler({ stage, details })).catch(() => {});
}

module.exports = { repairAiReport, repairWeeklyReport: repairAiReport };
