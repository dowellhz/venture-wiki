"use strict";

const { Result } = require("../shared/result.js");
const { runIndustryResearchRepairStep } = require("./industry-research-pipeline.js");
const { resolveIndustryResearchTemplate } = require("./industry-research-templates.js");
const {
  recoverInterruptedIndustryResearch
} = require("./industry-research-interrupted-recovery-service.js");

const RETRYABLE_REPAIR_ERROR_MARKERS = [
  "fetch failed",
  "network",
  "timeout",
  "timed out",
  "econn",
  "socket",
  "temporarily unavailable",
  "调用失败",
  "服务不可用",
  "暂不可用"
];

function createIndustryResearchDraftRepairService({
  openDeepResearchClient,
  researchSourceService,
  appendAuditEvent = async () => {}
} = {}) {
  async function repairDraft({ draft = {}, report = "", review = {}, decision = {}, context = {} } = {}) {
    if (!openDeepResearchClient?.runResearch || openDeepResearchClient.isEnabled?.() === false) {
      return Result.fail("Open Deep Research 修复服务不可用", {
        repair: failedRepair("Open Deep Research 修复服务不可用")
      });
    }
    const template = resolveIndustryResearchTemplate(
      draft.researchTemplate || draft.researchPlan?.template
    );
    const input = {
      openDeepResearchClient,
      researchSourceService,
      title: draft.title || "",
      template,
      researchRequirements: draft.researchPlan?.researchRequirements || "",
      planning: draft.researchPlan?.planning || null,
      repairReasons: decision.blockingReasons || [],
      repairFindings: review.factFindings || [],
      publicPages: review.pages || [],
      currentReport: report,
      context,
      appendAuditEvent
    };
    const outcome = draft.researchPlan?.generation?.status === "interrupted"
      ? await recoverInterruptedIndustryResearch({
          draft,
          template,
          publicPages: review.pages || [],
          openDeepResearchClient,
          researchSourceService,
          context,
          appendAuditEvent
        })
      : await runIndustryResearchRepairStep(input);
    if (!outcome?.ok) return outcome;
    const repairedReport = String(outcome.result?.report || "").trim();
    if (!outcome.repair?.ok || !repairedReport) {
      const error = outcome.repair?.error || "Open Deep Research 未返回修复后的正文";
      return Result.fail(error, { repair: { ...failedRepair(error), ...(outcome.repair || {}) } });
    }
    return Result.ok({
      report: repairedReport,
      review: outcome.hydratedResult || {},
      repair: outcome.repair
    });
  }

  return { repairDraft };
}

function hasRetryableIndustryResearchRepairFailure(draft = {}) {
  const repair = draft.researchPlan?.repair;
  return repair?.attempted === true
    && repair.ok !== true
    && repair.retryable !== false
    && isRetryableIndustryResearchRepairError(repair.error);
}

function isRetryableIndustryResearchRepairError(error = "") {
  const text = String(error || "").trim().toLowerCase();
  return Boolean(text) && RETRYABLE_REPAIR_ERROR_MARKERS.some((marker) => text.includes(marker));
}

function hasRepairableIndustryResearchFactFindings(value = {}) {
  const findings = Array.isArray(value)
    ? value
    : value?.researchPlan?.factFindings;
  return (Array.isArray(findings) ? findings : []).some((finding) => (
    finding?.resolved !== true
      && ["critical", "high"].includes(String(finding?.severity || "").toLowerCase())
  ));
}

function failedRepair(error) {
  return {
    attempted: true,
    ok: false,
    error: String(error || ""),
    threadId: "",
    qualityPassed: null,
    remainingQualityReason: ""
  };
}

module.exports = {
  createIndustryResearchDraftRepairService,
  hasRepairableIndustryResearchFactFindings,
  hasRetryableIndustryResearchRepairFailure,
  isRetryableIndustryResearchRepairError
};
