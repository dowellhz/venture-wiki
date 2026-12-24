"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { nowIso } = require("../shared/document-analysis-utils.js");
const {
  buildProspectusDossierWarnings,
  inspectProspectusResearchDossier
} = require("./prospectus-analysis-quality-service.js");
const {
  buildProspectusAnalysisPrompt,
  buildProspectusRepairPrompt
} = require("./prospectus-analysis-report-builder.js");
const {
  buildFallbackResearchPlan,
  normalizeResearchPlan,
  dedupeExternalSources
} = require("./prospectus-external-research-service.js");
const {
  createProspectusOdrProgressReporter,
  buildDossierMonitor
} = require("./prospectus-analysis-progress-service.js");
const {
  applyProspectusFindingPatches,
  applyProspectusReportEdits,
  enforceBlockingFindingRemovals
} = require("./prospectus-report-remediation-service.js");
const { BOUNDED_ODR_CONFIG } = require("./prospectus-report-generation-service.js");
const {
  createProspectusAnalysisResearchService
} = require("./prospectus-analysis-research-service.js");
const {
  buildDeepGenerationCoverage,
  buildProspectusDeepAnalysisModules,
  buildProspectusDeepSynthesisPrompt
} = require("./prospectus-deep-analysis-framework.js");
const { ensureProspectusValuationScenarioBoundary } = require("./prospectus-valuation-scenario-policy.js");
const { applySafeProspectusValuationTable } = require("./prospectus-valuation-table-builder.js");

function createProspectusAnalysisService({
  openDeepResearchClient,
  reportGenerationService = null,
  externalResearchService = null,
  researchDossierService = null,
  researchCheckpointService = null,
  factAuditService = null,
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const analysisResearchService = createProspectusAnalysisResearchService({
    externalResearchService,
    researchDossierService,
    researchCheckpointService,
    audit
  });

  function isEnabled() {
    return Boolean(reportGenerationService?.isEnabled?.() || openDeepResearchClient?.isEnabled?.());
  }

  async function analyzeProspectus(input = {}, context = {}) {
    if (!isEnabled()) return Result.fail("招股书报告生成服务未启用");
    const metadata = input.metadata || input.parsedProspectus?.metadata || {};
    await audit.record("industry.prospectus.analysis.start", {
      companyName: metadata.companyName || "",
      documentVersion: metadata.documentVersion || "",
      pageCount: metadata.pageCount || 0,
      startedAt: nowIso(now)
    });
    const research = await analysisResearchService.prepare(input, context, metadata);
    const { researchPlan, externalSources, researchDossier } = research;
    const dossierMonitor = buildDossierMonitor(researchDossier);
    const dossierIssue = inspectProspectusResearchDossier(researchDossier);
    const dossierWarnings = buildProspectusDossierWarnings(researchDossier);
    context.reportProgress?.({
      stage: "prospectus-evidence-dossier",
      stageIndex: 4,
      status: dossierIssue ? "failed" : (dossierWarnings.length ? "warning" : "success"),
      message: dossierIssue ? "结构化证据档案存在安全阻断，分析已停止。" : (dossierWarnings.length ? "结构化证据档案完成，存在非阻断覆盖提示。" : "结构化证据档案完成。"),
      detail: dossierIssue || dossierWarnings.join("；") || `${dossierMonitor.claimCount} 项主张，${dossierMonitor.evidenceCount} 条证据，${dossierMonitor.acceptedExternalInsightCount} 项外部新增洞察，${dossierMonitor.technicalArtifactCount} 项技术材料，${dossierMonitor.unresolvedQuestionCount} 项待核问题。`,
      monitor: { ...dossierMonitor, failed: Boolean(dossierIssue), failClosed: Boolean(dossierIssue), warningCount: dossierWarnings.length, degraded: researchDossier.generation?.status === "degraded" }
    });
    if (dossierIssue) return Result.fail(`结构化证据档案安全校验失败：${dossierIssue}`);
    await analysisResearchService.persistCheckpoint({
      prospectusId: input.prospectusId,
      metadata,
      researchPlan,
      externalSources,
      researchDossier,
      restored: research.restored
    }, context);
    context.reportProgress?.({
      stage: "prospectus-analysis",
      stageIndex: 4,
      message: "正在生成观点明确的 IPO 基本面分析。",
      detail: `已整理 ${externalSources.length} 条外部补证和 ${dossierMonitor.acceptedExternalInsightCount} 项可入正文洞察；普通单一来源按归因使用，高风险结论继续严格核验。`,
      monitor: {
        kind: "prospectus",
        activity: "analysis",
        externalSourceCount: externalSources.length,
        acceptedExternalInsightCount: dossierMonitor.acceptedExternalInsightCount
      }
    });
    const generationInput = { ...input, metadata, researchPlan, researchDossier, externalSources };
    const generated = reportGenerationService?.generateAnalysisModules
      ? await generateDeepProspectusReport(reportGenerationService, generationInput, context)
      : await generateLegacyProspectusReport({ reportGenerationService, openDeepResearchClient, input: generationInput, context, now });
    if (!generated.ok) return Result.fail(generated.error || "招股书报告生成失败");
    const report = String(generated.report || "").trim();
    await audit.record("industry.prospectus.analysis.complete", {
      companyName: metadata.companyName || "",
      reportLength: report.length,
      externalSourceCount: externalSources.length,
      acceptedExternalInsightCount: dossierMonitor.acceptedExternalInsightCount,
      attributedExternalInsightCount: dossierMonitor.attributedExternalInsightCount,
      generationMethod: generated.generation?.method || "bounded_odr_fallback",
      generationElapsedSeconds: Number(generated.generation?.elapsedSeconds || 0),
      threadId: generated.threadId || "",
      completedAt: nowIso(now)
    });
    return Result.ok({
      report,
      researchPlan,
      researchDossier,
      externalSources,
      sources: Array.isArray(generated.sources) ? generated.sources : [],
      threadId: generated.threadId || "",
      assistantId: generated.assistantId || "",
      generation: {
        ...(generated.generation || { method: "bounded_odr_fallback" }),
        researchCheckpointUsed: Boolean(research.restored)
      }
    });
  }

  async function repairProspectusAnalysis(input = {}, context = {}) {
    const metadata = input.metadata || input.parsedProspectus?.metadata || {};
    const blockingFindings = [
      ...(input.quality?.factAudit?.blockingFindings || []),
      ...(input.quality?.repairFindings || [])
    ];
    const blockingFindingCount = blockingFindings.length;
    context.reportProgress?.({
      stage: "prospectus-analysis-repair",
      stageIndex: 4,
      message: "正在修复招股书解读的结论或证据结构。",
      detail: input.quality?.reason || "质量门禁未通过",
      monitor: {
        kind: "prospectus",
        activity: "analysis_repair",
        method: "structured_json_model",
        repairAttempt: Number(input.repairAttempt || 1),
        blockingFindingCount
      }
    });
    const valuationFindings = blockingFindings.filter(isValuationFinding);
    const scalarFindings = blockingFindings.filter((finding) => !isValuationFinding(finding));
    const ledgerPatched = applyProspectusFindingPatches(input.draftReport, scalarFindings);
    let report = ledgerPatched.report;
    const resolvedCodes = new Set(ledgerPatched.appliedCodes);
    const deterministicValuation = rebuildAuthoritativeValuation(report, input.researchDossier, valuationFindings);
    if (deterministicValuation.resolved) {
      report = deterministicValuation.report;
      for (const finding of valuationFindings) resolvedCodes.add(String(finding.code || "fact_audit_finding"));
    }
    const models = [];
    for (let findingIndex = 0; findingIndex < blockingFindings.length; findingIndex += 1) {
      const finding = blockingFindings[findingIndex];
      const code = String(finding.code || "fact_audit_finding");
      if (resolvedCodes.has(code)) continue;
      if (!structuredJsonModelService?.generateJson) continue;
      reportFindingRepairProgress(context, { status: "running", code, findingIndex, findingCount: blockingFindings.length, repairAttempt: Number(input.repairAttempt || 1) });
      const singleFindingInput = buildSingleFindingRepairInput(input, finding);
      const generated = await runWithRepairHeartbeat(() => structuredJsonModelService.generateJson({
        label: `招股书解读定点修复-${code}`,
        operation: "prospectus_report_repair",
        usageType: "入库生成",
        timeoutMs: 180000,
        maxTokens: 6000,
        auditMeta: {
          companyName: metadata.companyName || "",
          repairAttempt: Number(input.repairAttempt || 1),
          blockingFindingCount: 1,
          findingCode: code
        },
        messages: [
          {
            role: "system",
            content: "你是 IPO 招股书事实修订编辑。只基于给定报告、单条事实审计、结构化证据档案和招股书页码生成一个最小编辑；不得新增搜索、不得解释修订过程。返回 JSON 对象，唯一字段 edits 为 {code,match,replacement} 数组。"
          },
          { role: "user", content: buildProspectusRepairPrompt({ ...singleFindingInput, draftReport: report }) }
        ]
      }, context), context, { code, findingIndex, findingCount: blockingFindings.length, repairAttempt: Number(input.repairAttempt || 1) });
      if (!generated.ok) {
        reportFindingRepairProgress(context, { status: "warning", code, findingIndex, findingCount: blockingFindings.length, repairAttempt: Number(input.repairAttempt || 1), applied: false });
        continue;
      }
      if (generated.model) models.push(generated.model);
      const patched = applyProspectusReportEdits(report, generated.value?.edits, [finding]);
      const applied = patched.appliedCodes.includes(code);
      reportFindingRepairProgress(context, { status: applied ? "success" : "warning", code, findingIndex, findingCount: blockingFindings.length, repairAttempt: Number(input.repairAttempt || 1), applied });
      if (!applied) continue;
      report = patched.report;
      resolvedCodes.add(code);
    }
    const unresolvedFindings = blockingFindings.filter((finding) => !resolvedCodes.has(String(finding.code || "fact_audit_finding")));
    const enforced = enforceBlockingFindingRemovals(report, unresolvedFindings.filter((finding) => !isValuationFinding(finding)));
    for (const code of enforced.enforcedCodes) resolvedCodes.add(code);
    const unresolvedFindingCodes = blockingFindings
      .map((finding) => String(finding.code || "fact_audit_finding"))
      .filter((code) => !resolvedCodes.has(code));
    if (!resolvedCodes.size) {
      const reason = structuredJsonModelService?.generateJson
        ? "招股书解读结构化修复未返回可执行编辑"
        : "招股书解读结构化修复服务不可用";
      return Result.fail(reason);
    }
    const normalizedReport = ensureProspectusValuationScenarioBoundary(enforced.report);
    const structuredValuation = applySafeProspectusValuationTable(normalizedReport, input.researchDossier);
    report = structuredValuation.ok
      && (structuredValuation.anchor?.source === "fact_ledger"
        || structuredValuation.mode === "qualitative"
        || !valuationFindings.length)
      ? structuredValuation.report
      : normalizedReport;
    context.reportProgress?.({
      stage: "prospectus-analysis-repair",
      stageIndex: 4,
      status: unresolvedFindingCodes.length ? "warning" : "success",
      message: unresolvedFindingCodes.length ? "招股书解读已完成部分定点修复。" : "招股书解读定点修复稿完成。",
      detail: `${report.length} 字符；事实账本修复 ${ledgerPatched.appliedCodes.length} 项；共落地 ${resolvedCodes.size} 项；剩余 ${unresolvedFindingCodes.length} 项交由定向复审。`,
      monitor: {
        kind: "prospectus",
        activity: "analysis_repair",
        method: [
          ledgerPatched.appliedCodes.length ? "fact_ledger" : "",
          deterministicValuation.resolved ? "authoritative_valuation_rebuild" : "",
          models.length ? "structured_json_model" : ""
        ].filter(Boolean).join("+") || "no_change",
        generationStatus: unresolvedFindingCodes.length ? "partial" : "complete",
        reportChars: report.length,
        blockingFindingCount,
        appliedEditCount: resolvedCodes.size,
        factLedgerPatchCount: ledgerPatched.appliedCodes.length,
        enforcedFindingCount: enforced.enforcedCodes.length,
        unresolvedFindingCount: unresolvedFindingCodes.length
      }
    });
    return Result.ok({
      report,
      sources: [],
      model: Array.from(new Set(models)).join(","),
      resolvedFindingCodes: Array.from(resolvedCodes),
      unresolvedFindingCodes
    });
  }

  async function auditProspectusAnalysis(input = {}, context = {}) {
    if (!factAuditService?.auditReport) return Result.fail("招股书事实审计服务未配置");
    return factAuditService.auditReport(input, context);
  }

  return {
    isEnabled,
    analyzeProspectus,
    repairProspectusAnalysis,
    auditProspectusAnalysis
  };
}

function isValuationFinding(finding = {}) {
  return String(finding.category || "").toLowerCase() === "valuation"
    || /valuation|bear[\s\S]*base[\s\S]*bull|估值|倍数|股权价值|企业价值|企業價值/iu
      .test(`${finding.code || ""}\n${finding.reportMatch || ""}\n${finding.problem || ""}`);
}

function rebuildAuthoritativeValuation(report = "", researchDossier = {}, findings = []) {
  if (!findings.length) return { resolved: false, report };
  const rebuilt = applySafeProspectusValuationTable(
    ensureProspectusValuationScenarioBoundary(report),
    researchDossier
  );
  if (!rebuilt.ok || (rebuilt.anchor?.source !== "fact_ledger" && rebuilt.mode !== "qualitative")) {
    return { resolved: false, report };
  }
  return { resolved: true, report: rebuilt.report };
}

async function runWithRepairHeartbeat(run, context, meta, intervalMs = 15000) {
  const startedAt = Date.now();
  const timer = setInterval(() => {
    reportFindingRepairProgress(context, { ...meta, status: "running", heartbeat: true, elapsedSeconds: Math.round((Date.now() - startedAt) / 1000) });
  }, intervalMs);
  timer.unref?.();
  try {
    return await run();
  } finally {
    clearInterval(timer);
  }
}

function reportFindingRepairProgress(context, { status, code, findingIndex = 0, findingCount = 0, repairAttempt = 1, applied, heartbeat = false, elapsedSeconds = 0 }) {
  const ordinal = findingIndex + 1;
  context.reportProgress?.({
    stage: "prospectus-analysis-repair",
    stageIndex: 4,
    status,
    message: heartbeat
      ? `仍在修复事实阻断项 ${ordinal}/${findingCount}。`
      : status === "success"
        ? `事实阻断项 ${ordinal}/${findingCount} 已修复。`
        : status === "warning"
          ? `事实阻断项 ${ordinal}/${findingCount} 未产生可执行编辑。`
          : `正在修复事实阻断项 ${ordinal}/${findingCount}。`,
    detail: heartbeat ? `${code}；已等待 ${elapsedSeconds} 秒。` : code,
    monitor: {
      kind: "prospectus",
      activity: "analysis_repair_finding",
      findingCode: code,
      findingIndex: ordinal,
      findingCount,
      repairAttempt,
      applied,
      heartbeat,
      elapsedSeconds
    }
  });
}

async function generateDeepProspectusReport(reportGenerationService, input, context) {
  const modules = buildProspectusDeepAnalysisModules(input);
  const coverage = buildDeepGenerationCoverage(modules, input.parsedProspectus?.pageCount || input.parsedProspectus?.pages?.length || 0);
  if (coverage.uniqueEvidencePageCount < coverage.expectedMinimumEvidencePages) {
    return Result.fail(`招股书深度分析证据页覆盖不足：${coverage.uniqueEvidencePageCount}/${coverage.expectedMinimumEvidencePages}`);
  }
  context.reportProgress?.({
    stage: "prospectus-analysis",
    stageIndex: 4,
    status: "running",
    message: "正在执行四模块招股书深度分析。",
    detail: `${coverage.uniqueEvidencePageCount} 个不重复证据页；${modules.map((module) => `${module.label}${module.pageNumbers.length}页`).join("、")}。`,
    monitor: { kind: "prospectus", activity: "deep_analysis", ...coverage }
  });
  const moduleResult = await reportGenerationService.generateAnalysisModules({ modules, metadata: input.metadata }, context);
  if (!moduleResult.ok) return moduleResult;
  const prompt = buildProspectusDeepSynthesisPrompt({
    metadata: input.metadata,
    researchPlan: input.researchPlan,
    researchDossier: input.researchDossier,
    moduleReports: moduleResult.modules,
    externalSources: input.externalSources,
    userFocus: input.userFocus
  });
  const synthesis = await reportGenerationService.generateReport({
    prompt,
    metadata: input.metadata,
    mode: "deep_synthesis",
    limits: { maxTokens: 24000, timeoutMs: 300000, maxAttempts: 2 }
  }, context);
  if (!synthesis.ok) return synthesis;
  return Result.ok({
    ...synthesis,
    generation: {
      ...(synthesis.generation || {}),
      ...coverage,
      moduleReportChars: moduleResult.modules.map((module) => ({ key: module.key, chars: module.report.length }))
    }
  });
}

function buildSingleFindingRepairInput(input = {}, finding = {}) {
  const factFindings = input.quality?.factAudit?.blockingFindings || [];
  const isFactFinding = factFindings.includes(finding);
  return {
    ...input,
    quality: {
      ...(input.quality || {}),
      reason: finding.problem || finding.reason || input.quality?.reason || "质量门禁未通过",
      factAudit: {
        ...(input.quality?.factAudit || {}),
        blockingFindings: isFactFinding ? [finding] : []
      },
      repairFindings: isFactFinding ? [] : [finding]
    }
  };
}

async function generateLegacyProspectusReport({ reportGenerationService, openDeepResearchClient, input, context, now }) {
  const prompt = buildProspectusAnalysisPrompt(input);
  return reportGenerationService?.generateReport
    ? reportGenerationService.generateReport({ prompt, metadata: input.metadata, resume: context.checkpointData?.prospectusAnalysis }, context)
    : runBoundedLegacyReport({ prompt, context, openDeepResearchClient, now });
}

async function runBoundedLegacyReport({ prompt, context, openDeepResearchClient, now }) {
  if (!openDeepResearchClient?.isEnabled?.()) return Result.fail("招股书报告生成服务未启用");
  const progress = createProspectusOdrProgressReporter({
    reportProgress: context.reportProgress,
    stage: "prospectus-analysis",
    stageIndex: 4,
    message: "正在执行受限招股书成稿。",
    activity: "report_synthesis",
    monitorMeta: { method: "bounded_odr_fallback", fallbackUsed: true },
    now
  });
  try {
    const result = await openDeepResearchClient.runResearch({
      prompt,
      config: BOUNDED_ODR_CONFIG,
      signal: context.signal,
      checkpoint: context.checkpoint,
      resume: context.checkpointData?.prospectusAnalysis,
      onHeartbeat: progress.heartbeat
    });
    const report = String(result?.report || "").trim();
    if (!report) return Result.fail("招股书解读模型未返回报告正文");
    progress.complete({ reportLength: report.length, sourceCount: result.sources?.length || 0 });
    return Result.ok({
      ...result,
      report,
      generation: { method: "bounded_odr_fallback", fallbackUsed: true }
    });
  } catch (error) {
    if (context.signal?.aborted) throw error;
    return Result.fail(error);
  }
}

module.exports = {
  createProspectusAnalysisService,
  buildFallbackResearchPlan,
  normalizeResearchPlan,
  dedupeExternalSources
};
