"use strict";

const { buildEntryRegenerationCompareReport } = require("./entry-version-service.js");
const {
  findEntryById,
  collectPreservedFieldsFromMergeDecisions
} = require("./entry-workflow-state-utils.js");
const {
  buildEntryRemediationOutcome
} = require("./entry-remediation-outcome-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createEntryRegenerationCompareService({
  now,
  appendAuditEvent
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function buildAndAuditRegenerationCompare({
    persisted,
    approval,
    originalEntry,
    previousEntrySnapshot,
    draft,
    payload = {},
    generationState = {},
    supplemental = {}
  }) {
    const entryId = persisted.entryId || approval?.entryId || originalEntry.id;
    const finalEntry = findEntryById(persisted.state, entryId);
    const remediationCandidate = persisted.autoApproved ? (finalEntry || draft) : draft;
    const compareReport = buildEntryRegenerationCompareReport({
      previous: previousEntrySnapshot,
      next: remediationCandidate,
      quality: draft.quality,
      preservedFields: collectPreservedFieldsFromMergeDecisions(approval?.decisions),
      generatedAt: now()
    });
    compareReport.remediationOutcome = buildEntryRemediationOutcome({
      previous: previousEntrySnapshot,
      next: remediationCandidate,
      remediationPlan: payload.remediationPlan || {
        targetFields: payload.targetFields || []
      },
      generationState,
      supplemental
    });
    await audit.record("entry.regenerate.compare", {
      actor: payload.actor || "自动更新",
      entryId,
      draftId: draft.id,
      diff: compareReport.diff,
      preservedFields: compareReport.preservedFields,
      quality: compareReport.quality,
      autoActions: compareReport.autoActions,
      remediationOutcome: compareReport.remediationOutcome
    });
    if (supplemental.source && compareReport.remediationOutcome) {
      await audit.record(compareReport.remediationOutcome.qualityImproved
        ? "entry.field_supplement.applied"
        : "entry.field_supplement.not_applied", {
        actor: payload.actor || "自动更新",
        entryId,
        draftId: draft.id,
        ...compareReport.remediationOutcome
      });
    }
    return { entryId, compareReport };
  }

  return { buildAndAuditRegenerationCompare };
}

module.exports = {
  createEntryRegenerationCompareService
};
