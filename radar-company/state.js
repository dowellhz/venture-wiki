const { isDeepStrictEqual } = require("node:util");

const {
  createRadarCompanyEntryLookup,
  findRadarCompanyEntry,
  radarCandidateIdentityKey,
  isSafeRadarNameContainment
} = require("./candidate-utils.js");
const { isCandidateAutoIngestSuppressed } = require("./auto-ingest-suppression.js");
const { applyVerifiedCanonicalName } = require("./candidate-canonical-name.js");
const {
  RADAR_CANDIDATE_STAGES,
  RADAR_WORKFLOW_EVENTS,
  normalizeRadarCandidateWorkflow,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const STATUS_RANK = {
  succeeded: 4,
  failed: 3,
  running: 2,
  retrying: 2,
  "": 1
};

function reconcileFinancingRadarState(state = {}, options = {}) {
  const radar = state.financingRadar || {};
  const entries = Array.isArray(state.entries) ? state.entries : [];
  const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
  const reconciled = reconcileRadarCandidatesWithEntries(candidates, entries, options);
  if (isDeepStrictEqual(candidates, reconciled)) {
    return { state, changed: false, candidates: reconciled };
  }
  const nextState = {
    ...state,
    financingRadar: {
      ...radar,
      candidates: reconciled,
      updatedAt: options.now || new Date().toISOString()
    }
  };
  return { state: nextState, changed: true, candidates: reconciled };
}

function reconcileRadarCandidatesWithEntries(candidates = [], entries = [], options = {}) {
  if (options.preserveRecords) {
    const findEntry = createRadarCompanyEntryLookup(entries);
    return candidates.map(candidate => {
      if (!candidate || !String(candidate.companyName || "").trim()) return candidate;
      const workflow = normalizeRadarCandidateWorkflow(candidate.workflow, candidate);
      // Terminal and manually blocked records are immutable during routine worker reads.
      // They can only re-enter reconciliation through an explicit workflow transition.
      if (["published", "archived", "failed", "blocked"].includes(workflow.outcome)
        || workflow.stage === RADAR_CANDIDATE_STAGES.PUBLISHED
        || candidate.autoIngestStatus === "succeeded") return candidate;
      return reconcileOneCandidate(candidate, findEntry, options.now || new Date().toISOString());
    });
  }
  const now = options.now || new Date().toISOString();
  const findEntry = createRadarCompanyEntryLookup(entries);
  const normalized = (candidates || [])
    .filter((candidate) => candidate && String(candidate.companyName || "").trim())
    .map((candidate) => reconcileOneCandidate(candidate, findEntry, now));
  return dedupeReconciledCandidates(normalized);
}

function reconcileOneCandidate(candidate, findEntry, now) {
  const canonicalCandidate = applyVerifiedCanonicalName(candidate);
  if (isCandidateAutoIngestSuppressed(canonicalCandidate)) {
    const currentWorkflow = normalizeRadarCandidateWorkflow(canonicalCandidate.workflow, canonicalCandidate);
    const workflowPatch = currentWorkflow.stage === RADAR_CANDIDATE_STAGES.ARCHIVED
      ? { workflow: currentWorkflow }
      : radarCandidateWorkflowPatch(canonicalCandidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, { updatedAt: now });
    return {
      ...canonicalCandidate,
      status: "已归档",
      entryId: "",
      entryTitle: "",
      autoIngestStatus: "suppressed",
      autoIngestEntryId: "",
      ...workflowPatch
    };
  }
  const matched = findEntry(canonicalCandidate.companyName);
  if (!matched) {
    const workflow = normalizeMissingEntryWorkflow(canonicalCandidate);
    return {
      ...canonicalCandidate,
      workflow,
      entryId: "",
      entryTitle: "",
      autoIngestEntryId: "",
      autoIngestStatus: canonicalCandidate.autoIngestStatus === "succeeded"
        ? ""
        : (canonicalCandidate.autoIngestStatus || ""),
      status: isLinkedCandidateStatus(canonicalCandidate.status)
        ? "新公司，待入库"
        : (canonicalCandidate.status || "新公司，待入库")
    };
  }

  const alreadyLinked = canonicalCandidate.autoIngestEntryId === matched.id;
  const shouldFinishStaleRun = canonicalCandidate.autoIngestStatus === "running"
    && !canonicalCandidate.entryId;
  const succeeded = canonicalCandidate.autoIngestStatus === "succeeded" || alreadyLinked || shouldFinishStaleRun;
  const currentWorkflow = normalizeRadarCandidateWorkflow(canonicalCandidate.workflow, canonicalCandidate);
  const workflowPatch = succeeded
    ? currentWorkflow.stage === RADAR_CANDIDATE_STAGES.PUBLISHED
      ? { workflow: currentWorkflow }
      : radarCandidateWorkflowPatch(canonicalCandidate, RADAR_WORKFLOW_EVENTS.PUBLISHED, { updatedAt: now })
    : currentWorkflow.stage === RADAR_CANDIDATE_STAGES.PUBLISHED
      ? radarCandidateWorkflowPatch(canonicalCandidate, RADAR_WORKFLOW_EVENTS.REOPEN, { updatedAt: now })
      : { workflow: currentWorkflow };
  return {
    ...canonicalCandidate,
    status: succeeded ? "已存在，已入库" : "已存在，待更新融资历史",
    entryId: matched.id,
    entryTitle: matched.title,
    autoIngestStatus: succeeded ? "succeeded" : (canonicalCandidate.autoIngestStatus || ""),
    autoIngestEntryId: succeeded
      ? (canonicalCandidate.autoIngestEntryId || matched.id)
      : (canonicalCandidate.autoIngestEntryId || ""),
    autoIngestAt: succeeded ? (canonicalCandidate.autoIngestAt || now) : (canonicalCandidate.autoIngestAt || ""),
    autoIngestError: succeeded ? "" : (canonicalCandidate.autoIngestError || ""),
    ...workflowPatch
  };
}

function dedupeReconciledCandidates(candidates) {
  const byKey = new Map();
  for (const candidate of candidates || []) {
    const key = radarCandidateIdentityKey(candidate);
    if (!key) continue;
    const old = byKey.get(key);
    byKey.set(key, old ? mergeCandidateRecord(old, candidate) : candidate);
  }
  return Array.from(byKey.values());
}

function mergeCandidateRecord(left, right) {
  const preferred = compareCandidateQuality(left, right) >= 0 ? left : right;
  const other = preferred === left ? right : left;
  return {
    ...other,
    ...preferred,
    companyName: preferred.companyName || other.companyName || "",
    sourceUrl: preferred.sourceUrl || other.sourceUrl || "",
    status: preferred.status || other.status || "",
    entryId: preferred.entryId || other.entryId || "",
    entryTitle: preferred.entryTitle || other.entryTitle || "",
    autoIngestStatus: preferred.autoIngestStatus || other.autoIngestStatus || "",
    autoIngestEntryId: preferred.autoIngestEntryId || other.autoIngestEntryId || "",
    autoIngestJobId: preferred.autoIngestJobId || other.autoIngestJobId || "",
    autoIngestAt: preferred.autoIngestAt || other.autoIngestAt || "",
    autoIngestError: preferred.autoIngestStatus === "succeeded" ? "" : (preferred.autoIngestError || other.autoIngestError || ""),
    autoIngestAttempts: preferred.autoIngestAttempts || other.autoIngestAttempts || 0,
    autoIngestNextRetryAt: preferred.autoIngestNextRetryAt || other.autoIngestNextRetryAt || "",
    workflow: normalizeRadarCandidateWorkflow(preferred.workflow || other.workflow, preferred),
    feishuNotifiedAt: preferred.feishuNotifiedAt || other.feishuNotifiedAt || "",
    feishuNotifyResult: preferred.feishuNotifyResult || other.feishuNotifyResult || null
  };
}

function normalizeMissingEntryWorkflow(candidate = {}) {
  const workflow = normalizeRadarCandidateWorkflow(candidate.workflow, candidate);
  if (workflow.stage !== RADAR_CANDIDATE_STAGES.PUBLISHED) return workflow;
  return radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.REOPEN).workflow;
}

function compareCandidateQuality(left, right) {
  const leftScore = candidateQualityScore(left);
  const rightScore = candidateQualityScore(right);
  if (leftScore !== rightScore) return leftScore - rightScore;
  return String(left.updatedAt || left.autoIngestAt || "") >= String(right.updatedAt || right.autoIngestAt || "") ? 1 : -1;
}

function candidateQualityScore(candidate = {}) {
  const ingestStatus = candidate.autoIngestStatus || "";
  return (
    (STATUS_RANK[ingestStatus] || 0) * 100 +
    (candidate.entryId ? 20 : 0) +
    (candidate.entryTitle ? 10 : 0) +
    (candidate.feishuNotifiedAt ? 5 : 0)
  );
}

function isLinkedCandidateStatus(value) {
  return /(已存在|已入库|待更新融资历史)/.test(String(value || ""));
}

module.exports = {
  findRadarCompanyEntry,
  reconcileFinancingRadarState,
  reconcileRadarCandidatesWithEntries,
  radarCandidateIdentityKey,
  isSafeRadarNameContainment
};
