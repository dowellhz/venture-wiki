"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildCompanyProfileRemediationPlan
} = require("../company/entry-integration-public.js");
const {
  createCompanyEntryRemediationCompletionService,
  readRemainingTargetFields
} = require("./company-entry-remediation-completion-service.js");

class RemediationIncompleteError extends Error {
  constructor(message, detail = {}) {
    super(message);
    this.name = "RemediationIncompleteError";
    this.detail = detail;
  }
}

function createCompanyEntryAutoRemediationService({
  entryWorkflowService,
  deferEntryRemediation,
  completeEntryRemediation = async () => Result.ok({ status: "completed" }),
  companyProfileLineageRepairService = null,
  readEntry = null,
  buildRemediationPlan = buildCompanyProfileRemediationPlan,
  appendAuditEvent = async () => {},
  maxAttempts = 3
} = {}) {
  if (!entryWorkflowService?.regenerateEntryDraft) throw new TypeError("entryWorkflowService is required");
  if (typeof deferEntryRemediation !== "function") throw new TypeError("deferEntryRemediation is required");
  const audit = createAuditRecorder(appendAuditEvent);
  const completionService = createCompanyEntryRemediationCompletionService({
    deferEntryRemediation,
    completeEntryRemediation,
    readEntry,
    buildRemediationPlan,
    appendAuditEvent
  });

  async function remediateEntry({
    entryId,
    actor = "公司历史质量自动修复",
    qualityProfile = "financing_radar",
    remediationPlan: suppliedRemediationPlan = null,
    context = {}
  } = {}) {
    let entry;
    try {
      entry = typeof readEntry === "function" ? await readEntry(entryId) : { id: entryId };
    } catch (error) {
      return Result.fail(error, { entryId, status: "failed", attempts: 0 });
    }
    if (!entry) return Result.fail("Entry not found", { entryId, status: "failed", attempts: 0 });
    const remediationPlan = suppliedRemediationPlan?.planId
      ? suppliedRemediationPlan
      : buildRemediationPlan({
        entry,
        qualityProfile,
        context: { ...context, entryId }
      });
    if (remediationPlan.intent === "evidence_lineage_backfill") {
      if (!companyProfileLineageRepairService?.repairEntry) {
        return Result.fail("Company profile lineage repair service is unavailable", {
          entryId,
          status: "failed"
        });
      }
      const repaired = await companyProfileLineageRepairService.repairEntry({
        entryId,
        remediationPlan,
        actor
      });
      if (!repaired?.ok) return repaired;
      await completeEntryRemediation({
        entryId,
        attempts: 0,
        remediationPlan,
        remainingTargetFields: repaired.remainingTargetFields || []
      });
      return Result.ok({
        ...repaired,
        remediationPlan,
        attempts: 0
      });
    }
    await audit.record("company.profile_v2.remediation_planned", {
      actor,
      entryId,
      remediationPlan
    });
    let attempt = 0;
    let latest = null;
    const executeAttempt = withRetry(async () => {
      attempt += 1;
      const regeneration = await entryWorkflowService.regenerateEntryDraft({
        entryId,
        actor,
        autoApprove: false,
        qualityProfile,
        remediationAttempt: attempt,
        remediationPlan,
        targetFields: remediationPlan.targetSections,
        bypassQualityGate: false,
        versionReason: `自动补搜修复并发布（第 ${attempt} 次）`,
        versionSource: "company_auto_remediation"
      }, context);
      latest = regeneration;
      if (regeneration?.ok && regeneration.autoApproved) return regeneration;

      const draftId = regeneration?.draftId || "";
      if (draftId && entryWorkflowService.approveDraft) {
        const approveDraft = () => entryWorkflowService.approveDraft({
          draftId,
          reviewer: actor,
          autoApproved: true,
          bypassQualityGate: false,
          remediationPlan,
          qualityProfile,
          versionReason: `自动补搜修复并发布（第 ${attempt} 次）`,
          versionSource: "company_auto_remediation"
        });
        let approval = regeneration?.ok ? await approveDraft() : null;
        if (!approval?.ok && entryWorkflowService.autoFixDraft) {
          await entryWorkflowService.autoFixDraft({
            draftId,
            actor,
            qualityProfile,
            remediationPlan
          });
          approval = await approveDraft();
        }
        latest = approval || regeneration;
        if (approval?.ok) return { ...approval, autoApproved: true };
      }
      throw new RemediationIncompleteError(
        regeneration?.error || latest?.error || "自动修复后仍未通过质量门",
        { attempt, draftId }
      );
    }, {
      maxAttempts,
      baseDelayMs: 0,
      shouldRetry: (error) => error instanceof RemediationIncompleteError,
      onRetry: ({ attempt: failedAttempt }) => audit.record("company.entry_auto_remediation.retry", {
        actor,
        entryId,
        failedAttempt,
        reason: latest?.error || "质量门未通过"
      })
    });

    try {
      const result = await executeAttempt();
      return completionService.finalizePublishedRemediation({
        result,
        entryId,
        actor,
        attempt,
        remediationPlan,
        qualityProfile
      });
    } catch (error) {
      if (!(error instanceof RemediationIncompleteError)) {
        await audit.record("company.entry_auto_remediation.failed", {
          actor,
          entryId,
          attempts: attempt,
          reason: error?.message || String(error)
        });
        return Result.fail(error, { entryId, status: "failed", attempts: attempt });
      }
      const deferred = await deferEntryRemediation({
        entryId,
        draftId: error.detail?.draftId || latest?.draftId || "",
        actor,
        attempts: attempt,
        reason: `自动补搜 ${attempt} 次后仍未通过质量门：${error.message}`,
        remediationPlan
      });
      if (!deferred?.ok) return Result.fail(deferred?.error || "自动重试排期失败", { entryId, status: "failed", attempts: attempt });
      await audit.record("company.entry_auto_remediation.deferred", {
        actor,
        entryId,
        attempts: attempt,
        reason: error.message,
        nextRetryAt: deferred.nextRetryAt || ""
      });
      await audit.record("company.profile_v2.remediation_deferred", {
        actor,
        entryId,
        draftId: error.detail?.draftId || latest?.draftId || "",
        attempts: attempt,
        reason: error.message,
        nextRetryAt: deferred.nextRetryAt || "",
        remediationPlan
      });
      return Result.ok({
        entryId,
        status: "deferred",
        attempts: attempt,
        reason: error.message,
        remediationPlan,
        nextRetryAt: deferred.nextRetryAt || ""
      });
    }
  }

  return { remediateEntry };
}

module.exports = {
  RemediationIncompleteError,
  createCompanyEntryAutoRemediationService,
  readRemainingTargetFields
};
