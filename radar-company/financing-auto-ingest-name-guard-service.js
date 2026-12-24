"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");
const { inspectAutoIngestCandidateName } = require("./auto-ingest-utils.js");
const { applyRadarCompanyNameNormalization } = require("./radar-company-name-normalizer.js");

const INVALID_NAME_ARCHIVE_REASON = "invalid-financing-candidate-company-name";

function createFinancingAutoIngestNameGuardService(deps = {}) {
  const persistCandidate = deps.persistCandidate;
  const audit = createAuditRecorder(deps.appendAuditEvent || deps.stateStore?.appendAuditEvent);
  const now = deps.now || (() => new Date());

  async function archiveInvalidCandidateNames(state = {}) {
    const candidates = Array.isArray(state.financingRadar?.candidates)
      ? state.financingRadar.candidates
      : [];
    const nextCandidates = candidates.slice();
    let changed = false;
    for (const [index, candidate] of candidates.entries()) {
      const nextCandidate = guardCandidateName(candidate, now);
      if (nextCandidate === candidate) continue;
      const saved = await persistCandidate(candidate, nextCandidate);
      nextCandidates[index] = saved && typeof saved === "object" ? saved : nextCandidate;
      changed = true;
      await recordArchivedCandidates([nextCandidates[index]]);
    }
    if (!changed) return state;

    const nextRadar = {
      ...(state.financingRadar || {}),
      candidates: nextCandidates,
      updatedAt: now().toISOString()
    };
    return { ...state, financingRadar: nextRadar };
  }

  async function recordArchivedCandidates(candidates) {
    for (const candidate of candidates.filter((item) => item.archiveReason === INVALID_NAME_ARCHIVE_REASON)) {
      await audit.record("financing.radar.auto_ingest.invalid_candidate_name", {
        actor: "融资雷达后台",
        companyName: candidate.companyName,
        sourceUrl: candidate.sourceUrl,
        reason: candidate.autoIngestError || ""
      });
    }
  }

  return { archiveInvalidCandidateNames };
}

function guardCandidateName(candidate, now) {
  if (!candidate?.companyName) return candidate;
  if (["succeeded", "running", "failed"].includes(candidate.autoIngestStatus || "")) return candidate;
  const normalized = applyRadarCompanyNameNormalization(candidate);
  if (normalized.companyName && !normalized.needsAi && normalized.companyName !== candidate.companyName) {
    return normalized.candidate;
  }
  const inspection = inspectAutoIngestCandidateName(candidate);
  if (inspection.ok) return candidate;
  const timestamp = now().toISOString();
  return {
    ...candidate,
    status: "已归档",
    autoIngestStatus: "failed",
    autoIngestAt: timestamp,
    autoIngestJobId: "",
    autoIngestError: inspection.reason,
    autoIngestNextRetryAt: "",
    archivedAt: timestamp,
    archiveReason: INVALID_NAME_ARCHIVE_REASON,
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, { updatedAt: timestamp })
  };
}

module.exports = {
  createFinancingAutoIngestNameGuardService,
  guardCandidateName
};
