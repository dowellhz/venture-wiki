"use strict";

function createEntryRegenerationAutoApprovalService({
  approveDraftInState,
  appendRegenerationCoverageAudit,
  sanitizePublishedCompanyIntroAfterRegeneration,
  stateWriter = null,
  writeState = null
} = {}) {
  const persistence = stateWriter || (writeState ? { write: writeState } : null);
  async function maybeAutoApproveRegenerationDraft({
    state,
    entry,
    draft,
    workingSources,
    payload = {}
  }) {
    if (payload.autoApprove === false) return { approval: null, blocked: null };
    const approval = await approveDraftInState(state, {
      draftId: draft.id,
      reviewer: payload.actor || "自动更新",
      autoApproved: true,
      bypassQualityGate: payload.bypassQualityGate === true,
      qualityProfile: payload.qualityProfile || draft.qualityProfile || "",
      remediationPlan: payload.remediationPlan || null,
      targetFields: payload.targetFields || []
    }, { persist: false });
    if (!approval.ok) {
      await persistence.write(state);
      return {
        approval,
        blocked: {
          ok: false,
          state,
          draftId: draft.id,
          error: approval.error || "自动更新失败"
        }
      };
    }
    await appendRegenerationCoverageAudit({
      state,
      entryId: approval.entryId || entry.id,
      sources: workingSources,
      actor: payload.actor || "自动更新"
    });
    if (!payload.remediationPlan?.planId) {
      sanitizePublishedCompanyIntroAfterRegeneration(state, approval.entryId || entry.id);
    }
    return { approval, blocked: null };
  }

  return { maybeAutoApproveRegenerationDraft };
}

module.exports = {
  createEntryRegenerationAutoApprovalService
};
