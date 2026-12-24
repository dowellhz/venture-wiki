"use strict";

const { isEntryPresentationCandidate } = require("./entry-presentation-candidate-policy.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");

function createEntryPresentationReconciliationService({ repository, jobService, appendAuditEvent = async () => {} } = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function reconcile({ limit = 1000 } = {}) {
    const entries = await repository.readEntryPresentationCandidates({ limit });
    const candidates = entries.filter(isEntryPresentationCandidate);
    const summary = { ok: true, scanned: entries.length, candidates: candidates.length, queued: 0, ready: 0, failed: [] };
    for (const entry of candidates) {
      const result = await jobService.ensurePresentation(entry.id, {
        reason: "speed_report_reconciliation",
        actor: "PPT 补偿巡检"
      });
      if (!result.ok) summary.failed.push({ entryId: entry.id, error: result.error });
      else if (result.ready) summary.ready += 1;
      else if (!result.duplicate) summary.queued += 1;
    }
    await audit.record("entry.presentation.reconciled", {
      actor: "PPT 补偿巡检", ...summary, failed: summary.failed.slice(0, 20)
    });
    return summary;
  }

  return { reconcile };
}

module.exports = { createEntryPresentationReconciliationService };
