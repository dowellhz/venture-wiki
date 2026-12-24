"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { inspectProspectusAnalysisQuality } = require("./prospectus-analysis-quality-service.js");
const {
  inspectProspectusValuationScenarios,
  readValuationScenarioSection
} = require("./prospectus-valuation-scenario-quality-service.js");
const { ensureProspectusValuationScenarioBoundary } = require("./prospectus-valuation-scenario-policy.js");
const { applySafeProspectusValuationTable } = require("./prospectus-valuation-table-builder.js");

function createProspectusValuationRepairService({
  analysisService,
  factAuditService,
  entryStore,
  prospectusStore,
  entryVersionService,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function repairPublishedValuation({ entryId = "", prospectusId = "", apply = false } = {}, context = {}) {
    if (!entryId || !prospectusId) return Result.fail("entryId and prospectusId are required");
    if (!entryStore?.readEntryById || !prospectusStore?.readProspectusById) return Result.fail("估值修复存储未配置");
    const [entry, prospectus, researchDossier] = await Promise.all([
      entryStore.readEntryById(entryId),
      prospectusStore.readProspectusById(prospectusId),
      prospectusStore.readProspectusResearchBundle?.(prospectusId)
    ]);
    if (!entry) return Result.fail("已发布招股书文章不存在");
    if (!prospectus) return Result.fail("招股书任务不存在");
    const report = String(entry.companyIntro || "").trim();
    if (!report) return Result.fail("已发布招股书文章正文为空");
    const generation = entry.researchPlan?.generation || prospectus.data?.generation || {};
    const valuationFinding = inspectProspectusValuationScenarios(report, { applies: true, researchDossier });
    if (valuationFinding.ok) return Result.ok({ changed: false, applied: false, entryId, prospectusId, reason: "估值情景已经完整" });
    if (!analysisService?.repairProspectusAnalysis) return Result.fail("招股书定点修复服务未配置");
    const quality = inspectProspectusAnalysisQuality(report, { researchDossier, generation });
    const repairQuality = quality.ok ? {
      ...quality,
      ok: false,
      reason: valuationFinding.reason,
      repairFindings: valuationFinding.repairFindings
    } : quality;
    const repairResult = await repairValuationWithRetry({
      analysisService,
      metadata: prospectus.data?.metadata || { companyName: prospectus.companyName },
      report,
      quality: repairQuality,
      researchDossier,
      externalSources: entry.publicPages || [],
      context
    });
    if (!repairResult.ok) return repairResult;
    const nextReport = repairResult.report;
    const nextQuality = inspectProspectusAnalysisQuality(nextReport, { researchDossier, generation });
    if (!nextQuality.ok) return Result.fail(`估值修复后质量门未通过：${nextQuality.reason || "未知问题"}`);
    const factAudit = await auditRepairedReport({
      factAuditService,
      metadata: prospectus.data?.metadata || { companyName: prospectus.companyName },
      report: nextReport,
      researchDossier,
      context
    });
    if (!factAudit.ok) return factAudit;
    if (!apply) {
      return Result.ok({
        changed: true,
        applied: false,
        entryId,
        prospectusId,
        beforeChars: report.length,
        afterChars: nextReport.length,
        report: nextReport,
        quality: nextQuality,
        factAudit: factAudit.audit
      });
    }
    if (!entryVersionService?.updateEntry || !prospectusStore?.upsertProspectus) return Result.fail("估值修复写入服务未配置");
    const timestamp = now();
    const update = await entryVersionService.updateEntry({
      entryId,
      actor: "AI自动修复",
      reason: "补全 Bear/Base/Bull 收入、倍数与可复算估值情景",
      patch: { companyIntro: nextReport }
    });
    if (!update?.ok) return Result.fail(update?.error || "估值修复文章写入失败");
    const saveProspectus = await prospectusStore.upsertProspectus({
      ...prospectus,
      data: {
        ...(prospectus.data || {}),
        quality: { ...nextQuality, factAudit: factAudit.audit },
        factAudit: factAudit.audit,
        valuationRepair: { appliedAt: timestamp, entryId, method: "targeted_structured_repair" }
      },
      updatedAt: timestamp
    });
    if (saveProspectus?.ok === false) return Result.fail(saveProspectus.error || "估值修复任务状态写入失败");
    await audit.record("industry.prospectus.valuation_repaired", {
      prospectusId,
      entryId,
      companyName: prospectus.companyName,
      beforeChars: report.length,
      afterChars: nextReport.length,
      method: "targeted_structured_repair"
    });
    return Result.ok({ changed: true, applied: true, entryId, prospectusId, beforeChars: report.length, afterChars: nextReport.length });
  }

  return { repairPublishedValuation };
}

async function repairValuationWithRetry({ analysisService, metadata, report, quality, researchDossier, externalSources, context }) {
  let draftReport = report;
  let currentQuality = quality;
  let repairAttempt = 1;
  const run = withRetry(async () => {
    const repaired = await analysisService.repairProspectusAnalysis({
      metadata,
      parsedProspectus: { metadata, pages: [] },
      draftReport,
      quality: currentQuality,
      researchDossier,
      externalSources,
      repairAttempt
    }, context);
    if (!repaired.ok) throw createRepairError(repaired.error || "估值情景定点修复失败", false);
    draftReport = ensureProspectusValuationScenarioBoundary(String(repaired.report || "").trim());
    const structuredValuation = applySafeProspectusValuationTable(draftReport, researchDossier);
    if (structuredValuation.ok) draftReport = structuredValuation.report;
    const valuation = inspectProspectusValuationScenarios(draftReport, { applies: true, researchDossier });
    if (valuation.ok) return draftReport;
    currentQuality = { ok: false, reason: valuation.reason, repairFindings: valuation.repairFindings };
    throw createRepairError(`估值修复仍不完整：${valuation.reason}`, true);
  }, {
    maxAttempts: 2,
    baseDelayMs: 0,
    backoff: "fixed",
    signal: context?.signal || null,
    shouldRetry: (error) => error?.retryable === true,
    onRetry: ({ nextAttempt }) => { repairAttempt = nextAttempt; }
  });
  try {
    return Result.ok({ report: await run() });
  } catch (error) {
    return Result.fail(error);
  }
}

function createRepairError(message, retryable) {
  const error = new Error(String(message || "估值情景定点修复失败"));
  error.retryable = Boolean(retryable);
  return error;
}

async function auditRepairedReport({ factAuditService, metadata, report, researchDossier, context }) {
  if (!factAuditService?.auditReport) return Result.fail("估值修复事实审计服务未配置");
  const result = await factAuditService.auditReport({
    metadata,
    parsedProspectus: { metadata, pages: [] },
    draftReport: report,
    researchDossier,
    targetFindings: [{
      code: "valuation_scenarios_incomplete",
      category: "valuation_math",
      reportClaim: readValuationScenarioSection(report),
      requiredCorrection: "核对收入基数、估值倍数、隐含价值、计算公式和P/S或EV/Sales口径。"
    }]
  }, context);
  if (!result.ok) return Result.fail(result.error || "估值修复事实审计失败");
  const blockers = result.audit?.blockingFindings || [];
  if (blockers.length || !result.audit?.ok) {
    return Result.fail(`估值修复事实审计未通过：${blockers[0]?.message || blockers[0]?.reason || "存在阻断项"}`);
  }
  return Result.ok({ audit: result.audit });
}

module.exports = {
  auditRepairedReport,
  createProspectusValuationRepairService,
  repairValuationWithRetry
};
