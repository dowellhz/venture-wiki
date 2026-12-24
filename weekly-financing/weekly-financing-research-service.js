"use strict";

const { buildWeeklyFinancingResearchPrompt } = require("./weekly-financing-research-prompt.js");
const {
  inspectWeeklyResearchReport,
  normalizeWeeklyResearchReportHeadings
} = require("./weekly-financing-research-quality.js");
const { buildAiWeeklyResearchFallback } = require("./weekly-financing-ai-research-fallback.js");
const {
  createWeeklyFinancingResearchAuditService
} = require("./weekly-financing-research-audit-service.js");
const {
  createWeeklyFinancingReportRepairService,
  buildAiWeeklyResearchRepairPrompt,
  buildWeeklyResearchRepairPrompt
} = require("./weekly-financing-report-repair-service.js");
const {
  mergeResearchContentIssues
} = require("./weekly-financing-research-content-quality.js");
const {
  collectWeeklyFinancingEntityIsolations
} = require("./weekly-financing-entity-isolation-service.js");
const { buildResearchDecision } = require("./weekly-financing-research-decision.js");
const { repairWeeklyReport } = require("./weekly-financing-research-repair-pipeline.js");

function createWeeklyFinancingResearchService({
  openDeepResearchClient,
  structuredJsonModelService = null,
  modelTextGenerationService = null,
  researchAuditService = null,
  reportRepairService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const aiResearchAuditService = researchAuditService || createWeeklyFinancingResearchAuditService({
    structuredJsonModelService,
    appendAuditEvent
  });
  const weeklyReportRepairService = reportRepairService || createWeeklyFinancingReportRepairService({
    modelTextGenerationService
  });

  function isEnabled() {
    return Boolean(openDeepResearchClient?.isEnabled?.());
  }

  async function runWeeklyFinancingResearch({
    digest,
    prompt = "",
    signal = null,
    checkpoint = null,
    resume = null,
    onHeartbeat = null,
    onStage = null,
    persistRawResearch = null,
    restoredResearch = null,
    executionContext = null
  } = {}) {
    const researchPrompt = String(prompt || buildWeeklyFinancingResearchPrompt(digest)).trim();
    if (!researchPrompt) throw new Error("Weekly financing research prompt 不能为空");
    const aiDigest = digest?.variant === "ai";
    await emitStage(onStage, "research.started", {
      variant: digest?.variant || "",
      eventCount: collectDigestEvents(digest).length,
      resumed: Boolean(resume?.threadId || restoredResearch?.report)
    });
    const startedAt = now();
    const rawResearch = await resolveRawResearch({
      enabled: isEnabled(),
      aiDigest,
      digest,
      researchPrompt,
      signal,
      checkpoint,
      resume,
      onHeartbeat,
      onStage,
      persistRawResearch,
      restoredResearch,
      openDeepResearchClient,
      now,
      startedAt
    });
    if (rawResearch.unavailable) return rawResearch.unavailable;
    const result = rawResearch.result;

    let report = normalizeWeeklyResearchReportHeadings(String(result.report || "").trim());
    let sources = Array.isArray(result.sources) ? result.sources : [];
    let quality = inspectWeeklyResearchReport(report, {
      variant: digest?.variant,
      region: digest?.region,
      generation: result
    });
    await emitStage(onStage, "quality.inspected", summarizeQuality(quality, report));
    const modelContext = { ...(executionContext || {}), signal: executionContext?.signal || signal };
    let factAudit = await auditWeeklyReport(aiResearchAuditService, { digest, report, sources }, modelContext);
    factAudit = mergeResearchContentIssues(factAudit, report);
    await emitStage(onStage, "audit.completed", summarizeAudit(factAudit));
    let isolatedEntities = collectWeeklyFinancingEntityIsolations(
      collectDigestEvents(digest),
      factAudit?.blockingIssues
    );
    let repair = null;
    let repairError = "";

    if (report && needsReportRepair({ quality, factAudit })) {
      await emitStage(onStage, "repair.started", {
        blockingIssueCount: factAudit?.blockingIssues?.length || 0,
        contentIssueCount: factAudit?.contentIssues?.length || 0,
        isolatedEntityCount: isolatedEntities.length
      });
      const repaired = await repairWeeklyReport({
        reportRepairService: weeklyReportRepairService,
        aiResearchAuditService,
        digest,
        report,
        sources,
        quality,
        factAudit,
        isolatedEntities,
        signal,
        executionContext: modelContext,
        onStage
      });
      ({ report, sources, quality, factAudit, isolatedEntities, repair, repairError } = repaired);
    }

    const decision = buildResearchDecision({
      aiDigest,
      report,
      sources,
      quality,
      factAudit,
      isolatedEntities,
      repair,
      repairError,
      result,
      startedAt,
      completedAt: now()
    });
    await emitStage(onStage, "research.decided", {
      ok: decision.finalResult.ok,
      status: decision.finalResult.status,
      reportLength: report.length,
      sourceCount: decision.finalResult.sourceCount,
      blockingIssueCount: decision.blockingIssues.length,
      contentIssueCount: decision.contentIssues.length,
      isolatedEntityCount: isolatedEntities.length,
      repairError
    });
    return decision.finalResult;
  }

  return { isEnabled, runWeeklyFinancingResearch };
}

async function resolveRawResearch({
  enabled,
  aiDigest,
  digest,
  researchPrompt,
  signal,
  checkpoint,
  resume,
  onHeartbeat,
  onStage,
  persistRawResearch,
  restoredResearch,
  openDeepResearchClient,
  now,
  startedAt
}) {
  if (!enabled && !String(restoredResearch?.report || "").trim()) {
    if (!aiDigest) throw new Error("Open Deep Research 未配置：缺少 OPEN_DEEP_RESEARCH_API_URL");
    const unavailable = buildUnavailableAiDraft(digest, "Open Deep Research 未配置，未执行行业研究", now);
    await emitStage(onStage, "research.failed", { reason: unavailable.error, retainedDraft: true });
    return { unavailable };
  }
  if (String(restoredResearch?.report || "").trim()) {
    await emitStage(onStage, "research.raw_restored", summarizeRawResearch(restoredResearch));
    return { result: restoredResearch };
  }
  try {
    const result = await openDeepResearchClient.runResearch({
      prompt: researchPrompt,
      usageDomain: "投融资报告",
      usageOperation: "weekly_financing_open_deep_research",
      signal,
      checkpoint,
      resume,
      onHeartbeat
    });
    await Promise.resolve(persistRawResearch?.(result));
    await emitStage(onStage, "research.raw_completed", summarizeRawResearch(result));
    return { result };
  } catch (error) {
    if (!aiDigest) throw error;
    const unavailable = buildUnavailableAiDraft(
      digest,
      `Open Deep Research 失败，真实研究未完成：${error.message || String(error)}`,
      now,
      startedAt
    );
    await emitStage(onStage, "research.failed", { reason: unavailable.error, retainedDraft: true });
    return { unavailable };
  }
}

function needsReportRepair({ quality = {}, factAudit = {} } = {}) {
  return !quality.ok
    || (factAudit.blockingIssues || []).length > 0
    || (factAudit.contentIssues || []).length > 0
    || factAudit.insightQuality?.needsEnhancement === true;
}

function buildUnavailableAiDraft(digest, warning, now, startedAt = "") {
  const fallback = buildAiWeeklyResearchFallback(digest, warning);
  const completedAt = now();
  return {
    ok: false,
    status: "failed",
    report: fallback.report,
    quality: {
      ...fallback.quality,
      ok: false,
      retainedDraft: true,
      publishable: false,
      reason: warning
    },
    threadId: "",
    assistantId: "unresearched_draft_fallback",
    sourceCount: fallback.sources.length,
    sources: fallback.sources,
    isolatedEntities: [],
    startedAt: startedAt || completedAt,
    completedAt,
    error: warning
  };
}

function collectDigestEvents(digest = {}) {
  return [...(digest.cnEvents || []), ...(digest.overseasEvents || [])];
}

async function emitStage(handler, stage, details = {}) {
  if (typeof handler !== "function") return;
  await Promise.resolve(handler({ stage, details })).catch(() => {});
}

function auditWeeklyReport(service, input, context) {
  const audit = service?.auditReport || service?.auditAiReport;
  if (typeof audit !== "function") throw new TypeError("融资周报事实审计服务缺少 auditReport");
  return audit.call(service, input, context);
}

function summarizeRawResearch(result = {}) {
  return {
    threadId: result.threadId || "",
    runId: result.runId || "",
    assistantId: result.assistantId || "",
    reportLength: String(result.report || "").length,
    sourceCount: Array.isArray(result.sources) ? result.sources.length : 0,
    completion: result.completion || null
  };
}

function summarizeQuality(quality = {}, report = "") {
  return {
    ok: Boolean(quality.ok),
    reportLength: String(report || "").length,
    missingHeadings: quality.missingHeadings || [],
    forbiddenHeadings: quality.forbiddenHeadings || [],
    hasUrl: Boolean(quality.hasUrl),
    warnings: quality.warnings || [],
    reason: quality.reason || ""
  };
}

function summarizeAudit(audit = {}) {
  return {
    available: !audit.auditUnavailable,
    issueCount: audit.issues?.length || 0,
    blockingIssueCount: audit.blockingIssues?.length || 0,
    contentIssueCount: audit.contentIssues?.length || 0,
    insightQuality: audit.insightQuality || null,
    issues: (audit.issues || []).map(projectTraceIssue),
    contentIssues: (audit.contentIssues || []).map(projectTraceIssue)
  };
}

function projectTraceIssue(issue = {}) {
  return {
    severity: issue.severity || "",
    type: issue.type || "",
    claimScope: issue.claimScope || "",
    blockingDecision: issue.blockingDecision || "",
    blockingReason: issue.blockingReason || "",
    companyName: issue.companyName || "",
    section: issue.section || "",
    message: issue.message || "",
    repairInstruction: issue.repairInstruction || ""
  };
}

module.exports = {
  createWeeklyFinancingResearchService,
  buildWeeklyFinancingResearchPrompt,
  buildAiWeeklyResearchRepairPrompt,
  buildWeeklyResearchRepairPrompt,
  inspectWeeklyResearchReport
};
