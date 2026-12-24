"use strict";

const { radarCandidateIdentityKey } = require("./candidate-utils.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch,
  reopenRadarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const ENTRY_DELETED_SUPPRESSION_CODE = "entry-deleted";

function suppressRadarCandidatesForDeletedEntry(financingRadar = {}, entry = {}, options = {}) {
  const entryId = String(entry.id || options.entryId || "").trim();
  if (!entryId) return { changed: false, financingRadar };
  const now = normalizeIso(options.now) || new Date().toISOString();
  const reason = String(options.reason || "条目已被人工删除，禁止同一候选再次自动入库").trim();
  const suppressions = { ...(financingRadar.autoIngestSuppressions || {}) };
  let changed = false;
  const candidates = (financingRadar.candidates || []).map((candidate) => {
    if (!candidateLinksEntry(candidate, entryId)) return candidate;
    const identityKey = radarCandidateIdentityKey(candidate);
    if (!identityKey) return candidate;
    const suppression = buildEntryDeleteSuppression({ candidate, entry, entryId, identityKey, now, reason });
    suppressions[identityKey] = suppression;
    changed = true;
    return applySuppressionToCandidate(candidate, suppression);
  });
  if (!changed) return { changed: false, financingRadar };
  return {
    changed: true,
    financingRadar: {
      ...financingRadar,
      candidates,
      autoIngestSuppressions: suppressions,
      updatedAt: now
    }
  };
}

function applyRadarAutoIngestSuppressions(candidates = [], suppressions = {}) {
  return (candidates || []).map((candidate) => {
    const identityKey = radarCandidateIdentityKey(candidate);
    const suppression = identityKey ? suppressions?.[identityKey] : null;
    return isActiveSuppression(suppression)
      ? applySuppressionToCandidate(candidate, suppression)
      : candidate;
  });
}

function restoreRadarCandidateSuppression(financingRadar = {}, candidateId = "") {
  const id = String(candidateId || "").trim();
  const candidate = (financingRadar.candidates || []).find((item) => String(item.id || "") === id);
  if (!candidate) return { changed: false, financingRadar };
  const identityKey = radarCandidateIdentityKey(candidate);
  const suppressions = { ...(financingRadar.autoIngestSuppressions || {}) };
  if (!identityKey || !Object.prototype.hasOwnProperty.call(suppressions, identityKey)) {
    return { changed: false, financingRadar };
  }
  delete suppressions[identityKey];
  const candidates = financingRadar.candidates.map((item) => (
    String(item.id || "") === id ? clearCandidateSuppression(item) : item
  ));
  return {
    changed: true,
    financingRadar: {
      ...financingRadar,
      candidates,
      autoIngestSuppressions: suppressions,
      updatedAt: new Date().toISOString()
    }
  };
}

function isCandidateAutoIngestSuppressed(candidate = {}) {
  return isActiveSuppression(candidate.autoIngestSuppression);
}

function applySuppressionToCandidate(candidate = {}, suppression = {}) {
  const detail = String(suppression.reason || "条目已删除，禁止自动重建").trim();
  return {
    ...candidate,
    status: "已归档",
    entryId: "",
    entryTitle: "",
    autoIngestStatus: "suppressed",
    autoIngestEntryId: "",
    autoIngestJobId: "",
    autoIngestError: "",
    autoIngestNextRetryAt: "",
    archiveReason: ENTRY_DELETED_SUPPRESSION_CODE,
    archivedAt: suppression.deletedAt || candidate.archivedAt || "",
    autoIngestSuppression: {
      ...suppression, blocked: true,
      previousJobId: candidate.autoIngestJobId || candidate.autoIngestSuppression?.previousJobId || suppression.previousJobId || ""
    },
    autoIngestBlock: {
      blocked: true,
      code: ENTRY_DELETED_SUPPRESSION_CODE,
      label: "已删除，禁止重建",
      detail,
      severity: "danger"
    },
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, {
      updatedAt: suppression.deletedAt || candidate.archivedAt || ""
    })
  };
}

function clearCandidateSuppression(candidate = {}) {
  const next = {
    ...candidate,
    status: "新公司，待入库",
    autoIngestStatus: "",
    autoIngestDisposition: "",
    autoIngestFailureCategory: "",
    autoIngestEntryId: "",
    autoIngestJobId: "",
    autoIngestError: "",
    autoIngestNextRetryAt: "",
    archivedAt: "",
    archiveReason: "",
    ...reopenRadarCandidateWorkflowPatch(candidate)
  };
  delete next.autoIngestSuppression;
  delete next.autoIngestBlock;
  return next;
}

function buildEntryDeleteSuppression({ candidate, entry, entryId, identityKey, now, reason }) {
  return {
    blocked: true,
    code: ENTRY_DELETED_SUPPRESSION_CODE,
    identityKey,
    entryId,
    previousJobId: candidate.autoIngestJobId || candidate.autoIngestSuppression?.previousJobId || "",
    entryTitle: String(entry.title || candidate.entryTitle || candidate.companyName || "").trim(),
    companyName: String(candidate.companyName || entry.title || "").trim(),
    sourceUrl: String(candidate.sourceUrl || "").trim(),
    reason,
    deletedAt: now
  };
}

function candidateLinksEntry(candidate = {}, entryId = "") {
  return [candidate.entryId, candidate.autoIngestEntryId]
    .some((value) => String(value || "").trim() === entryId);
}

function isActiveSuppression(value) {
  return Boolean(value && typeof value === "object" && value.blocked !== false);
}

function normalizeIso(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : "";
}

module.exports = {
  ENTRY_DELETED_SUPPRESSION_CODE,
  applyRadarAutoIngestSuppressions,
  candidateLinksEntry,
  isCandidateAutoIngestSuppressed,
  restoreRadarCandidateSuppression,
  suppressRadarCandidatesForDeletedEntry
};
