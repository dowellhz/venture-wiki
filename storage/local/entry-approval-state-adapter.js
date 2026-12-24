"use strict";

function createEntryApprovalStateAdapter({
  readState,
  appendAuditEvent = async () => {}
} = {}) {
  async function readApprovalState(payload = {}) {
    await appendAuditEvent("draft.approve.full_state_write", {
      actor: payload.reviewer || (payload.autoApproved ? "自动确认" : "更新人"),
      draftId: payload.draftId || "",
      autoApproved: Boolean(payload.autoApproved),
      bypassQualityGate: Boolean(payload.bypassQualityGate)
    }).catch(() => {});
    return readState();
  }

  return { readApprovalState };
}

module.exports = {
  createEntryApprovalStateAdapter
};
