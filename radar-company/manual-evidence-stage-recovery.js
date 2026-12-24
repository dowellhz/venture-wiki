"use strict";
const { Result } = require("../shared/result.js");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { validateManualEvidenceSourceIntent } = require("./manual-evidence-source-intent.js");
const { validateManualEvidenceProgress } = require("./manual-evidence-progress-contract.js");
const { MANUAL_EVIDENCE_WORK_PURPOSE } = require("../shared/radar-candidate-source-checkpoint.js");
function planManualEvidenceStageRecovery(intent, row) {
  const checked = validateManualEvidenceSourceIntent(intent);
  if (!checked.ok) return checked;
  const skip = disposition => Result.ok({ restored: false, disposition });
  if (intent.version !== 2) return skip("legacy");
  if (!row) return skip("obsolete");
  const checkpoint = row.work_checkpoint || {};
  if (checkpoint.manualEvidenceRecoveredIntentId === intent.id) return skip("replayed");
  if (["published", "archived"].includes(row.workflow_outcome)
    || row.candidate_key !== intent.identity.candidateKey || row.lease_id !== intent.identity.leaseId
    || Number(row.version) !== intent.identity.version || checkpoint.purpose !== MANUAL_EVIDENCE_WORK_PURPOSE
    || checkpoint.manualEvidence?.stage !== "fetching") return skip("obsolete");
  const previous = validateManualEvidenceProgress(checkpoint.manualEvidenceProgress);
  if (!previous.ok) return previous;
  const current = previous.progress, next = checked.intent.progress;
  if (["inputRevision", "requestKey"].some(key => current[key] !== next[key])
    || stableSerialize(current.urls) !== stableSerialize(next.urls)
    || stableSerialize(current.fetchBudget) !== stableSerialize(next.fetchBudget)
    || current.completed.some(item => !next.completed.some(value => value.url === item.url && value.sourceUrl === item.sourceUrl))
    || next.completed.some(item => !next.fetchBudget.attempts.includes(item.url))
    || next.completed.length <= current.completed.length) return skip("obsolete");
  if (row.lease_expired !== true) return Result.ok({ restored: false, disposition: "deferred",
    ...(row.lease_expires_at ? { nextAttemptAt: new Date(row.lease_expires_at).getTime() } : {}) });
  return Result.ok({ restored: true, disposition: "restore", sourcePatch: {
    sourceTextRef: intent.sourceSnapshot.ref, sourceTextSnapshot: intent.sourceSnapshot,
    sourceTextTruncated: false, manualEvidenceEvaluationStatus: "pending"
  }, checkpoint: { ...checkpoint, manualEvidenceRecoveredIntentId: intent.id,
    manualEvidenceProgress: { ...next, sourceSnapshot: intent.sourceSnapshot },
    manualEvidence: { ...checkpoint.manualEvidence, sourceSnapshot: intent.sourceSnapshot }
  } });
}
module.exports = { planManualEvidenceStageRecovery };
