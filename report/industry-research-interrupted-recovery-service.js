"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { buildIndustryResearchPrompt } = require("./industry-research-prompt-service.js");
const { hydrateResearchResultSourcesNonBlocking } = require("./industry-research-pipeline.js");
const { runIndustryOpenDeepResearch } = require("./industry-research-execution-service.js");
const {
  isRetryableOpenDeepResearchTransportError
} = require("../ai/public.js");

async function recoverInterruptedIndustryResearch({
  draft,
  template,
  publicPages = [],
  openDeepResearchClient,
  researchSourceService,
  context = {},
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const title = draft.title || "";
  const planning = draft.researchPlan?.planning || null;
  const resume = draft.researchPlan?.openDeepResearch || null;
  try {
    const result = await runIndustryOpenDeepResearch({
      openDeepResearchClient,
      context,
      appendAuditEvent,
      resume,
      audit: { title, researchTemplate: template.key, stage: "industry-research-recovery" },
      request: {
        prompt: buildIndustryResearchPrompt(
          title,
          template.key,
          draft.researchPlan?.researchRequirements || "",
          publicPages,
          planning
        ),
        preserveUnverifiedReport: true
      }
    });
    const review = await hydrateResearchResultSourcesNonBlocking({
      researchSourceService,
      result,
      title,
      researchTemplate: template.key,
      planning,
      verifiedPages: publicPages,
      context,
      appendAuditEvent
    });
    await audit.record("industry.research.interrupted_recovered", {
      actor: "行业研究自动恢复",
      title,
      researchTemplate: template.key,
      previousThreadId: resume?.threadId || "",
      threadId: result.threadId || "",
      runId: result.runId || "",
      reportLength: String(result.report || "").length
    });
    return Result.ok({
      result,
      hydratedResult: review,
      repair: {
        attempted: true,
        ok: Boolean(String(result.report || "").trim()),
        error: "",
        threadId: result.threadId || "",
        qualityPassed: null,
        remainingQualityReason: ""
      }
    });
  } catch (error) {
    if (context.signal?.aborted) throw error;
    const message = error?.message || String(error || "");
    await audit.record("industry.research.interrupted_recovery_failed", {
      actor: "行业研究自动恢复",
      title,
      researchTemplate: template.key,
      threadId: resume?.threadId || "",
      runId: resume?.runId || "",
      reason: message
    });
    return Result.fail(message, {
      repair: {
        attempted: true,
        ok: false,
        error: message,
        threadId: resume?.threadId || "",
        retryable: isRetryableOpenDeepResearchTransportError(error),
        qualityPassed: null,
        remainingQualityReason: "等待下一次自动复审"
      }
    });
  }
}

module.exports = { recoverInterruptedIndustryResearch };
