"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createCompanyEntryRemediationCompletionService({
  deferEntryRemediation,
  completeEntryRemediation,
  readEntry = null,
  buildRemediationPlan,
  appendAuditEvent = async () => {}
} = {}) {
  if (typeof deferEntryRemediation !== "function") throw new TypeError("deferEntryRemediation is required");
  if (typeof completeEntryRemediation !== "function") throw new TypeError("completeEntryRemediation is required");
  const audit = createAuditRecorder(appendAuditEvent);

  async function finalizePublishedRemediation({
    result,
    entryId,
    actor,
    attempt,
    remediationPlan,
    qualityProfile
  } = {}) {
    const publishedEntryId = result.entryId || entryId;
    const changed = result.compareReport?.diff?.type !== "unchanged";
    const remediationOutcome = result.compareReport?.remediationOutcome || null;
    const qualityImproved = remediationOutcome
      ? remediationOutcome.qualityImproved === true
      : changed;
    const remainingTargetFields = await readRemainingTargetFields({
      entryId: publishedEntryId,
      originalPlan: remediationPlan,
      qualityProfile,
      readEntry,
      buildRemediationPlan
    });
    if (remediationOutcome?.requiresRetry && remainingTargetFields.length) {
      return schedulePublishedRetry({
        result,
        entryId: publishedEntryId,
        actor,
        attempt,
        remediationPlan,
        remediationOutcome,
        remainingTargetFields
      });
    }
    return completePublishedRemediation({
      result,
      entryId: publishedEntryId,
      actor,
      attempt,
      remediationPlan,
      remediationOutcome,
      qualityImproved,
      remainingTargetFields
    });
  }

  async function schedulePublishedRetry({
    result,
    entryId,
    actor,
    attempt,
    remediationPlan,
    remediationOutcome,
    remainingTargetFields
  }) {
    const retryReason = buildPublishedRetryReason(remediationOutcome);
    const deferred = await deferEntryRemediation({
      entryId,
      draftId: result.draftId || "",
      actor,
      attempts: attempt,
      reason: retryReason,
      remediationPlan
    });
    if (!deferred?.ok) {
      return Result.fail(deferred?.error || "自动重试排期失败", {
        entryId,
        status: "published",
        attempts: attempt
      });
    }
    await audit.record("company.entry_auto_remediation.published", {
      actor,
      entryId,
      attempts: attempt
    });
    await audit.record("company.profile_v2.remediation_partial", {
      actor,
      entryId,
      attempts: attempt,
      reason: retryReason,
      nextRetryAt: deferred.nextRetryAt || "",
      remainingTargetFields,
      remediationPlan,
      remediationOutcome
    });
    return Result.ok({
      entryId,
      status: "published",
      remediationStatus: "scheduled",
      remainingTargetFields,
      attempts: attempt,
      remediationPlan,
      nextRetryAt: deferred.nextRetryAt || "",
      result: buildCompactResult(result)
    });
  }

  async function completePublishedRemediation({
    result,
    entryId,
    actor,
    attempt,
    remediationPlan,
    remediationOutcome,
    qualityImproved,
    remainingTargetFields
  }) {
    const completion = await completeEntryRemediation({
      entryId,
      attempts: attempt,
      remediationPlan,
      remainingTargetFields
    });
    if (completion?.ok === false) {
      await audit.record("company.profile_v2.remediation_state_update_failed", {
        actor,
        entryId,
        targetStatus: "completed",
        reason: completion.error || "状态更新失败"
      }).catch(() => {});
    }
    await audit.record("company.entry_auto_remediation.published", {
      actor,
      entryId,
      attempts: attempt
    });
    await audit.record(qualityImproved
      ? "company.profile_v2.remediation_applied"
      : "company.profile_v2.remediation_no_change", {
      actor,
      entryId,
      attempts: attempt,
      remediationPlan,
      diff: result.compareReport?.diff || null,
      remediationOutcome,
      sourceRevision: result.companyProfile?.sourceRevision || ""
    });
    return Result.ok({
      entryId,
      status: "published",
      remediationStatus: remainingTargetFields.length ? "completed_with_warnings" : "completed",
      remainingTargetFields,
      attempts: attempt,
      remediationPlan,
      result: buildCompactResult(result)
    });
  }

  return { finalizePublishedRemediation };
}

async function readRemainingTargetFields({
  entryId,
  originalPlan = {},
  qualityProfile = "",
  readEntry,
  buildRemediationPlan
} = {}) {
  if (typeof readEntry !== "function") return [];
  const refreshed = await readEntry(entryId);
  if (!refreshed) return [];
  const nextPlan = buildRemediationPlan({
    entry: refreshed,
    qualityProfile,
    context: { entryId }
  });
  const originalTargets = new Set([
    ...(originalPlan.targetFields || []),
    ...(originalPlan.targetSections || []).map((section) => `sections.${section}`)
  ].map(normalizeTargetField));
  return Array.from(new Set((nextPlan.targetFields || [])
    .map(normalizeTargetField)
    .filter((field) => originalTargets.has(field))));
}

function buildPublishedRetryReason(remediationOutcome = {}) {
  const reasons = Array.isArray(remediationOutcome.retryReasons)
    ? remediationOutcome.retryReasons.join("、")
    : "目标栏目未完成";
  return `条目已保留发布，但定点修复尚未闭环：${reasons}`;
}

function buildCompactResult(result = {}) {
  return {
    entryId: result.entryId || "",
    draftId: result.draftId || "",
    autoApproved: result.autoApproved === true,
    compareReport: result.compareReport || null
  };
}

function normalizeTargetField(value = "") {
  const field = String(value || "").trim();
  return field && !field.includes(".") ? `sections.${field}` : field;
}

module.exports = {
  createCompanyEntryRemediationCompletionService,
  readRemainingTargetFields
};
