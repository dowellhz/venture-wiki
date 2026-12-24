const { stableHash } = require("./wiki-lint-hash-utils.js");
const {
  compileCandidateEffect,
  getCandidateSpec,
  validateCandidatePayload
} = require("../shared/wiki-lint-candidate-registry.js");

function buildFinding(input, { id, now }) {
  const fingerprint = stableHash([
    input.category,
    input.targetType,
    input.targetId,
    input.title,
    input.message
  ].join("|"));
  const normalizedCandidates = normalizeCandidatesWithIssues(input.candidates, input.category);
  const candidates = normalizedCandidates.candidates;
  const autoApplyCandidateIds = computeAutoApplyCandidateIds(candidates);
  return {
    id: id("lint"),
    fingerprint,
    category: input.category,
    severity: input.severity || "warn",
    status: "open",
    targetType: input.targetType || "",
    targetId: input.targetId || "",
    title: input.title || "",
    message: input.message || "",
    detail: {
      ...(input.detail || {}),
      autoApplyCandidateIds,
      ...(normalizedCandidates.issues.length ? { candidateValidationIssues: normalizedCandidates.issues } : {})
    },
    candidates,
    preview: buildFindingPreview(input, candidates),
    createdAt: now(),
    updatedAt: now(),
    resolvedAt: ""
  };
}

function flushFindings(state, nextFindings, now) {
  const existing = new Map((state.lintFindings || []).map((finding) => [finding.fingerprint, finding]));
  const nextFingerprints = new Set(nextFindings.map((finding) => finding.fingerprint));
  const merged = nextFindings.map((finding) => {
    const previous = existing.get(finding.fingerprint);
    if (!previous) return markFindingSeen(finding, now);
    const preservedStatus = ["wontfix", "awaiting_review"].includes(previous.status) ? previous.status : "open";
    return {
      ...previous,
      ...finding,
      id: previous.id,
      status: preservedStatus,
      detail: markDetailSeen({ ...(previous.detail || {}), ...(finding.detail || {}) }, now),
      createdAt: previous.createdAt || finding.createdAt,
      updatedAt: now(),
      resolvedAt: ""
    };
  });
  for (const previous of state.lintFindings || []) {
    if (nextFingerprints.has(previous.fingerprint)) continue;
    if (previous.status === "resolved" || previous.status === "wontfix" || previous.status === "awaiting_review") {
      merged.push(previous);
      continue;
    }
    merged.push(markFindingNotSeen(previous, now));
  }
  state.lintFindings = merged
    .sort((a, b) => severityWeight(b.severity) - severityWeight(a.severity) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, 300);
  return {
    open: state.lintFindings.filter((finding) => finding.status === "open").length,
    resolved: state.lintFindings.filter((finding) => finding.status === "resolved").length,
    notSeen: state.lintFindings.filter((finding) => finding.detail?.notSeenInCurrentScan).length
  };
}

function markFindingSeen(finding = {}, now) {
  return {
    ...finding,
    detail: markDetailSeen(finding.detail || {}, now)
  };
}

function markFindingNotSeen(finding = {}, now) {
  const timestamp = now();
  const previousDetail = finding.detail || {};
  return {
    ...finding,
    status: finding.status || "open",
    detail: {
      ...previousDetail,
      notSeenInCurrentScan: true,
      notSeenSince: previousDetail.notSeenSince || timestamp,
      notSeenCount: normalizeCount(previousDetail.notSeenCount) + 1
    },
    updatedAt: timestamp,
    resolvedAt: finding.resolvedAt || ""
  };
}

function markDetailSeen(detail = {}, now) {
  const timestamp = now();
  const next = { ...detail };
  delete next.notSeenInCurrentScan;
  delete next.notSeenSince;
  delete next.notSeenCount;
  next.lastSeenAt = timestamp;
  return next;
}

function normalizeCount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function normalizeCandidates(candidates, category = "") {
  return normalizeCandidatesWithIssues(candidates, category).candidates;
}

function normalizeCandidatesWithIssues(candidates, category = "") {
  if (category === "fact_audit_status") return { candidates: [], issues: [] };
  const issues = [];
  const values = [];
  for (const [index, candidate] of (Array.isArray(candidates) ? candidates : []).entries()) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      issues.push({ candidateId: `candidate_${index + 1}`, reason: "candidate-object-required" });
      continue;
    }
    const kind = String(candidate.kind || "web_research").trim();
    const validation = validateCandidatePayload(kind, candidate.payload || {});
    if (validation.ok === false) {
      issues.push({
        candidateId: String(candidate.id || `candidate_${index + 1}`),
        kind,
        reason: validation.error,
        issues: validation.issues || []
      });
      continue;
    }
    values.push({
      id: String(candidate.id || `candidate_${index + 1}`).trim(),
      kind,
      label: String(candidate.label || kind || "自动修复").trim(),
      recommended: Boolean(candidate.recommended),
      autoApply: Boolean(candidate.autoApply),
      payload: validation.payload
    });
  }
  if (!values.length) {
    values.push({
      id: `research_${category || "finding"}`,
      kind: "web_research",
      label: "补检索并自动精修",
      recommended: true,
      autoApply: false,
      payload: {}
    });
  }
  let recommendedIndex = values.findIndex((candidate) => candidate.recommended);
  if (recommendedIndex < 0) recommendedIndex = values.findIndex((candidate) => candidate.autoApply);
  if (recommendedIndex < 0) recommendedIndex = 0;
  const normalized = values.map((candidate, index) => ({
    ...candidate,
    recommended: index === recommendedIndex
  }));
  applyAutoApplyConflictPolicy(normalized, issues);
  return { candidates: normalized, issues };
}

function applyAutoApplyConflictPolicy(candidates, issues) {
  const groups = new Map();
  for (const candidate of candidates.filter((item) => item.autoApply)) {
    const spec = getCandidateSpec(candidate.kind);
    if (!spec || spec.conflictGroup === "dispatch") continue;
    const key = spec.conflictGroup;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(candidate);
  }
  for (const [conflictGroup, members] of groups.entries()) {
    if (members.length <= 1) continue;
    const keeper = members.find((candidate) => candidate.recommended) || members[0];
    for (const candidate of members) {
      if (candidate === keeper) continue;
      candidate.autoApply = false;
      candidate.conflict = { group: conflictGroup, keptCandidateId: keeper.id };
      issues.push({
        candidateId: candidate.id,
        kind: candidate.kind,
        reason: "auto-apply-conflict",
        conflictGroup,
        keptCandidateId: keeper.id
      });
    }
  }
}

function computeAutoApplyCandidateIds(candidates) {
  const autoIds = (candidates || []).filter((candidate) => candidate.autoApply).map((candidate) => candidate.id);
  if (autoIds.length) return autoIds;
  const recommended = (candidates || []).find((candidate) => candidate.recommended);
  return recommended && recommended.autoApply ? [recommended.id] : [];
}

function compileCandidateEffects(finding, candidate) {
  const compiled = compileCandidateEffect(finding, candidate);
  return compiled.ok === true ? [compiled.effect] : [];
}

function buildCandidatePreview(finding, candidate) {
  return {
    findingId: finding.id,
    category: finding.category,
    targetType: finding.targetType,
    targetId: finding.targetId,
    candidateId: candidate.id,
    candidateKind: candidate.kind,
    label: candidate.label || candidate.kind,
    effects: compileCandidateEffects(finding, candidate)
  };
}

function buildFindingPreview(input, candidates) {
  const candidate = (candidates || []).find((item) => item.recommended) || (candidates || [])[0];
  if (!candidate) return null;
  return {
    category: input.category,
    targetType: input.targetType || "",
    targetId: input.targetId || "",
    recommendedCandidateId: candidate.id,
    effects: compileCandidateEffects(input, candidate)
  };
}

function severityWeight(severity) {
  return { error: 10, warn: 3, info: 1 }[severity] || 0;
}

module.exports = {
  buildFinding,
  flushFindings,
  normalizeCandidates,
  normalizeCandidatesWithIssues,
  compileCandidateEffects,
  buildCandidatePreview,
  buildFindingPreview,
  computeAutoApplyCandidateIds,
  severityWeight
};
