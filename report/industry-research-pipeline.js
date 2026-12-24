"use strict";

const { Result } = require("../shared/result.js");
const { normalizedReportIntegrity } = require("./industry-research-publication-policy.js");
const { buildFallbackIndustryResearchPlan } = require("./industry-research-plan-schema.js");
const {
  buildIndustryResearchPrompt,
  buildIndustryResearchRepairPrompt,
  normalizeResearchRequirements
} = require("./industry-research-prompt-service.js");
const {
  collectIndustryResearchSourceCandidates,
  verifiedIndustryResearchPages
} = require("./industry-research-source-candidates.js");
const { normalizeIndustryResearchSources } = require("./industry-research-report-utils.js");
const { runIndustryOpenDeepResearch } = require("./industry-research-execution-service.js");
const { runPipelineSteps } = require("./industry-research-step-runner.js");
const {
  buildPipelineInputRevision,
  createPipelineStageCheckpointService
} = require("../shared/pipeline-stage-checkpoint-service.js");
const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");
const {
  INDUSTRY_RESEARCH_PIPELINE_DEFINITION
} = require("./industry-research-pipeline-definition.js");

async function runIndustryResearchGenerationPipeline({
  title,
  template,
  researchRequirements,
  researchPlanService,
  researchSourceService,
  openDeepResearchClient,
  appendAuditEvent,
  now,
  context = {}
} = {}) {
  const startedAt = now();
  const stageCheckpoint = createPipelineStageCheckpointService({
    context,
    namespace: "industryResearchGeneration",
    taskId: context.jobId || title,
    inputRevision: buildPipelineInputRevision({ title, template: template.key, researchRequirements }),
    modelRevision: context.modelRevision || "runtime",
    designVersion: INDUSTRY_RESEARCH_PIPELINE_DEFINITION.designVersion,
    promptVersion: "industry-research-v2",
    stages: INDUSTRY_RESEARCH_PIPELINE_DEFINITION.checkpointStages,
    budget: { ...INDUSTRY_RESEARCH_PIPELINE_DEFINITION.budget, ...(context.budget || {}) }
  });
  const state = await runPipelineSteps([
    {
      name: "plan",
      run: async () => Result.ok({
        patch: {
          planningResult: await resolveIndustryResearchPlanning({
            researchPlanService,
            title,
            template,
            researchRequirements,
            context,
            now,
            appendAuditEvent
          })
        }
      })
    },
    {
      name: "seed-source",
      run: async (current) => {
        const planning = current.planningResult.plan;
        const seedResult = researchSourceService?.fetchSeedSources
          ? await researchSourceService.fetchSeedSources({
            title,
            researchTemplate: template.key,
            researchRequirements,
            planning
          }, context)
          : Result.ok({ pages: [], attempts: [], failures: [] });
        if (!seedResult.ok) {
          const warning = `种子来源抓取失败，已继续交由 Open Deep Research 搜索：${seedResult.error || "输入 URL 抓取失败"}`;
          await appendAuditEvent?.("industry.research.seed_source_warning", {
            actor: "行业研究来源抓取",
            title,
            researchTemplate: template.key,
            reason: warning,
            sourceAttempts: seedResult.attempts || []
          });
          return Result.ok({
            patch: {
              seedWarning: warning,
              seedResult: {
                ...seedResult,
                ok: true,
                pages: seedResult.pages || [],
                failures: seedResult.failures?.length
                  ? seedResult.failures
                  : [{ error: seedResult.error || "输入 URL 抓取失败" }]
              },
              seedPages: seedResult.pages || []
            }
          });
        }
        return Result.ok({ patch: { seedResult, seedPages: seedResult.pages || [] } });
      }
    },
    {
      name: "generate",
      run: async (current) => {
        const prompt = buildIndustryResearchPrompt(
          title,
          template.key,
          researchRequirements,
          current.seedPages,
          current.planningResult.plan
        );
        context.reportProgress?.({
          stage: "industry-research",
          stageIndex: 1,
          message: `正在提交「${title}」${template.label} Deep Research。`,
          detail: "Open Deep Research 会按结构化研究计划分题搜索、压缩资料并生成带来源报告。"
        });
        await appendAuditEvent?.("industry.research.start", {
          actor: "Open Deep Research",
          title,
          researchTemplate: template.key,
          planningMode: current.planningResult.plan.status,
          queryGroupCount: current.planningResult.plan.queryGroups?.length || 0,
          startedAt
        });
        const result = await runIndustryOpenDeepResearch({
          openDeepResearchClient,
          context,
          appendAuditEvent,
          audit: { title, researchTemplate: template.key },
          request: {
            prompt,
            preserveUnverifiedReport: true,
            onHeartbeat: (heartbeat = {}) => {
              context.reportProgress?.({
                stage: "industry-research",
                stageIndex: 1,
                message: `正在等待「${title}」${template.label} Deep Research 完成。`,
                detail: formatResearchHeartbeat(heartbeat)
              });
            }
          }
        });
        if (result.recoveredFromMissingCheckpoint) {
          await appendAuditEvent?.("industry.research.checkpoint_recovered", {
            actor: "Open Deep Research",
            title,
            researchTemplate: template.key,
            recoveryCount: result.recoveryCount,
            previousThreadId: result.previousThreadId || "",
            previousRunId: result.previousRunId || "",
            threadId: result.threadId || "",
            runId: result.runId || ""
          });
        }
        return Result.ok({ patch: { result } });
      }
    },
    {
      name: "source-audit",
      run: async (current) => {
        const hydratedResult = await hydrateResearchResultSourcesNonBlocking({
            researchSourceService,
            result: current.result,
            title,
            researchTemplate: template.key,
            planning: current.planningResult.plan,
            verifiedPages: current.seedPages,
            attempts: current.seedResult.attempts || [],
            context,
            appendAuditEvent
          });
        return Result.ok({ patch: { hydratedResult } });
      }
    },
    {
      name: "evidence-normalized",
      run: async (current) => {
        const checkpoint = stageCheckpoint.current();
        const sources = current.hydratedResult?.pages || [];
        const evidenceArtifact = createEvidenceBundleArtifact({
          inputRevision: checkpoint.inputRevision,
          collectedAt: checkpoint.createdAt,
          subject: { kind: "industry", name: title },
          provenance: {
            producer: "industry-report",
            strategy: "open-deep-research",
            providers: ["local-open-deep-research", "configured-search"],
            designVersion: checkpoint.designVersion,
            promptVersion: checkpoint.promptVersion,
            modelRevision: checkpoint.modelRevision
          },
          sources,
          conflicts: current.hydratedResult?.factFindings?.filter((finding) => finding.blocking) || [],
          completeness: {
            status: sources.length ? "collected" : "partial",
            gaps: (current.hydratedResult?.failures || []).map((failure) => failure.error).filter(Boolean)
          },
          budget: { modelCalls: 1 }
        });
        return Result.ok({
          patch: {
            evidenceBundle: evidenceArtifact.bundle,
            evidenceArtifactRef: evidenceArtifact.artifactRef
          }
        });
      }
    }
  ], { startedAt }, { appendAuditEvent, title, checkpointService: stageCheckpoint });
  return state;
}

async function hydrateResearchResultSourcesNonBlocking({
  appendAuditEvent,
  ...input
} = {}) {
  try {
    const result = await hydrateResearchResultSources(input);
    if (result?.ok !== false) return result;
    return fallbackHydratedResearchResult(input, result.error || "来源补充服务返回失败", result);
  } catch (error) {
    if (input.context?.signal?.aborted) throw error;
    const message = error?.message || String(error || "");
    await appendAuditEvent?.("industry.research.source_enrichment_warning", {
      actor: "行业研究来源补充",
      title: input.title,
      researchTemplate: input.researchTemplate,
      reason: message
    });
    return fallbackHydratedResearchResult(input, message);
  }
}

function fallbackHydratedResearchResult(input = {}, reason = "", previous = {}) {
  const sources = collectIndustryResearchSourceCandidates(input.result);
  return {
    ok: true,
    pages: normalizeIndustryResearchSources(sources).filter((page) => Boolean(page.url)),
    attempts: previous.attempts || input.attempts || [],
    failures: previous.failures?.length ? previous.failures : [{ error: reason }],
    relevanceError: reason,
    factFindings: [],
    reportIntegrity: normalizedReportIntegrity(null, input.result?.report)
  };
}

function formatResearchHeartbeat(heartbeat = {}) {
  const progress = heartbeat.progress || {};
  return [
    heartbeat.threadId ? `thread ${heartbeat.threadId}` : "",
    heartbeat.runId ? `run ${heartbeat.runId}` : "",
    progress.phase ? `阶段 ${progress.phase}` : "",
    progress.discoveredSources ? `已发现来源 ${progress.discoveredSources}` : "",
    progress.reportChars ? `正文 ${progress.reportChars} 字` : ""
  ].filter(Boolean).join("；") || "Open Deep Research 正在运行。";
}

async function runIndustryResearchRepairStep({
  openDeepResearchClient,
  researchSourceService,
  title,
  template,
  researchRequirements,
  planning,
  repairReasons = [],
  repairFindings = [],
  publicPages = [],
  currentReport = "",
  context = {},
  appendAuditEvent
} = {}) {
  context.reportProgress?.({
    stage: "industry-research-repair",
    stageIndex: 1,
    status: "warn",
    message: `「${title}」存在质量门阻断，正在对现有报告执行一次定点修订。`,
    detail: `已验证来源：${publicPages.length}；问题：${repairReasons.join("；")}；自动修复最多执行一次。`
  });
  await appendAuditEvent?.("industry.research.repair_started", {
    actor: "Open Deep Research",
    title,
    researchTemplate: template.key,
    sourceCount: publicPages.length,
    repairReasons
  });
  try {
    const result = await runIndustryOpenDeepResearch({
      openDeepResearchClient,
      context,
      appendAuditEvent,
      audit: { title, researchTemplate: template.key, stage: "industry-research-repair" },
      request: {
        prompt: buildIndustryResearchRepairPrompt({
          entryName: title,
          researchTemplate: template.key,
          researchRequirements,
          seedPages: publicPages,
          planning,
          repairReasons,
          repairFindings,
          currentReport
        }),
        preserveUnverifiedReport: true
      }
    });
    const hydratedResult = await hydrateResearchResultSources({
      researchSourceService,
      result,
      title,
      researchTemplate: template.key,
      planning,
      verifiedPages: publicPages,
      context
    });
    await appendAuditEvent?.("industry.research.repair_completed", {
      actor: "Open Deep Research",
      title,
      researchTemplate: template.key,
      threadId: result.threadId || "",
      sourceCount: verifiedIndustryResearchPages(hydratedResult.pages).length,
      reportLength: String(result.report || "").length
    });
    return Result.ok({
      repair: {
        attempted: true,
        ok: Boolean(String(result.report || "").trim()),
        error: "",
        threadId: result.threadId || "",
        qualityPassed: null,
        remainingQualityReason: ""
      },
      result,
      hydratedResult
    });
  } catch (error) {
    if (context.signal?.aborted) throw error;
    const message = error?.message || String(error || "");
    await appendAuditEvent?.("industry.research.repair_failed", {
      actor: "Open Deep Research",
      title,
      researchTemplate: template.key,
      reason: message
    });
    return Result.fail(message, {
      repair: {
        attempted: true,
        ok: false,
        error: message,
        threadId: "",
        qualityPassed: null,
        remainingQualityReason: ""
      }
    });
  }
}

async function hydrateResearchResultSources({
  researchSourceService,
  result = {},
  title = "",
  researchTemplate = "",
  planning = null,
  verifiedPages = [],
  attempts = [],
  context = {}
} = {}) {
  const sources = collectIndustryResearchSourceCandidates(result);
  if (!researchSourceService?.hydrateResearchSources) {
    return {
      ok: true,
      pages: normalizeIndustryResearchSources(sources).filter((page) => Boolean(page.url)),
      attempts,
      failures: [],
      relevanceError: "行业研究证据审计服务未配置",
      factFindings: [],
      reportIntegrity: normalizedReportIntegrity(null, result.report)
    };
  }
  return researchSourceService.hydrateResearchSources(sources, {
    title,
    researchTemplate,
    planning,
    report: result.report || "",
    verifiedPages,
    attempts
  }, context);
}

async function resolveIndustryResearchPlanning({
  researchPlanService,
  title,
  template,
  researchRequirements,
  context,
  now,
  appendAuditEvent
} = {}) {
  try {
    const input = { title, template: template.key, requirements: researchRequirements };
    const result = researchPlanService?.planResearchWithFallback
      ? await researchPlanService.planResearchWithFallback(input, context)
      : (researchPlanService?.planResearch ? await researchPlanService.planResearch(input, context) : null);
    if (result?.ok && result.plan) return result;
    return fallbackPlanning(result?.error || "行业研究规划服务未配置");
  } catch (error) {
    if (context?.signal?.aborted) throw error;
    return fallbackPlanning(error?.message || String(error || ""));
  }

  async function fallbackPlanning(reason) {
    const plan = buildFallbackIndustryResearchPlan({
      title,
      template: template.key,
      requirements: normalizeResearchRequirements(researchRequirements),
      reason,
      generatedAt: now()
    });
    await appendAuditEvent?.("industry.research.plan_fallback", {
      actor: "行业研究规划",
      title,
      researchTemplate: template.key,
      reason
    });
    return {
      ok: true,
      plan,
      model: "",
      durationMs: 0,
      warning: `研究规划已回退固定模板：${reason}`
    };
  }
}

module.exports = {
  hydrateResearchResultSources,
  hydrateResearchResultSourcesNonBlocking,
  resolveIndustryResearchPlanning,
  runIndustryResearchGenerationPipeline,
  runIndustryResearchRepairStep,
  runPipelineSteps
};
