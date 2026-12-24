const { Result } = require("../shared/result.js");
const { executeEntryApprovalPipeline } = require("./entry-approval-pipeline.js");
const { createEntryApprovalStateAdapter } = require("../storage/local/entry-approval-state-adapter.js");
const {
  resolveAutoApprovalQualityProfile,
  isRadarApprovalQualityProfile
} = require("./entry-auto-approval-quality-profile.js");
const {
  evaluateDraftPublicationFreshness
} = require("./draft-publication-freshness-policy.js");

function createEntryApprovalCommand({
  canUseDraftApprovalRepository,
  approveDraftWithRepository,
  appendAuditEvent,
  readState,
  wikiRepository,
  hasNoEvidence,
  applyAutoFixDraftRecords,
  appendAutoFixAudit,
  getDraftPublicationFreshnessConfig = () => ({}),
  now = () => new Date().toISOString(),
  pipeline,
  localStateAdapter = null,
  allowLocalStateFallback = true
}) {
  const stateAdapter = allowLocalStateFallback
    ? (localStateAdapter || createEntryApprovalStateAdapter({ readState, appendAuditEvent }))
    : null;

  async function approveDraft(payload) {
    if (canUseDraftApprovalRepository()) return approveDraftWithRepository(payload);
    if (!stateAdapter) throw repositoryRequiredError("approval");
    const state = await stateAdapter.readApprovalState(payload);
    return approveDraftInState(state, payload, { persist: true });
  }

  async function approveDraftInState(state, payload = {}, options = {}) {
    const repo = wikiRepository(state);
    const draft = repo.findDraftById(payload.draftId);
    if (!draft) return Result.fail("Draft not found", { state });
    if (draft.executionRetention?.status === "superseded") return Result.fail("该正文来自已失效的执行，需先与当前任务产物核对后再发布", { code: "SUPERSEDED_EXECUTION_DRAFT", state });
    const reviewer = payload.reviewer || (payload.autoApproved ? "自动确认" : "更新人");
    const approvalLabel = payload.autoApproved ? "自动确认通过" : "人工确认通过";
    const freshness = evaluateDraftPublicationFreshness(draft, {
      ...getDraftPublicationFreshnessConfig(),
      now
    });
    if (!freshness.publishable) {
      await appendAuditEvent("draft.approve.expired", {
        actor: reviewer,
        draftId: draft.id,
        title: draft.title,
        qualityProfile: draft.qualityProfile || "",
        expired: freshness.expired,
        undated: freshness.undated,
        referenceAt: freshness.referenceAt || "",
        expiresAt: freshness.expiresAt || "",
        maxAgeDays: freshness.maxAgeDays || 0,
        reason: freshness.reason || "草稿已不满足发布时效要求"
      });
      return Result.fail(`${freshness.reason || "草稿已不满足发布时效要求"}，系统已阻止发布。`, {
        state,
        publicationFreshness: freshness
      });
    }
    if (hasNoEvidence(draft, state)) {
      await appendAuditEvent("draft.approve.blocked", {
        actor: reviewer,
        draftId: draft.id,
        title: draft.title,
        reason: "草稿没有可用来源正文或原始网页"
      });
      return Result.fail("该草稿没有可用来源正文或原始网页，不能发布。请先重新抓取或上传材料。", { state });
    }
    await maybeAutoFixBeforeAutoApproval({ repo, draft, payload, reviewer });
    return executeEntryApprovalPipeline({
      state,
      repo,
      draft,
      payload,
      options,
      reviewer,
      approvalLabel
    }, pipeline);
  }

  async function maybeAutoFixBeforeAutoApproval({ repo, draft, payload = {}, reviewer = "" } = {}) {
    if (payload.autoApproved !== true) return null;
    if (hasTargetedApprovalScope(payload)) return null;
    const sources = repo.findSourcesByIds(draft.sourceIds || []);
    const qualityProfile = resolveAutoApprovalQualityProfile({ payload, draft, sources });
    if (!isRadarApprovalQualityProfile(qualityProfile)) return null;
    const result = applyAutoFixDraftRecords(draft, sources, {
      ...payload,
      qualityProfile,
      actor: reviewer || payload.reviewer || "自动确认"
    });
    if (!result.changed) return result;
    await appendAutoFixAudit({
      actor: reviewer || payload.reviewer || "自动确认",
      qualityProfile
    }, draft, result.fixed).catch(() => {});
    return result;
  }

  return { approveDraft, approveDraftInState, maybeAutoFixBeforeAutoApproval };
}

function repositoryRequiredError(operation) {
  return Object.assign(
    new Error(`Entry ${operation} repository is unavailable; full-state fallback is disabled.`),
    { code: "ENTRY_WORKFLOW_REPOSITORY_REQUIRED", retryable: false }
  );
}

function hasTargetedApprovalScope(payload = {}) {
  const plan = payload.remediationPlan || {};
  return [payload.targetFields, plan.targetFields, plan.targetSections]
    .some((values) => Array.isArray(values) && values.some((value) => String(value || "").trim()));
}

module.exports = {
  createEntryApprovalCommand
};
