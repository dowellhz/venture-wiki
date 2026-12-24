"use strict";

const { createCandidateMatchIndex } = require("./candidate-match-index.js");
const { candidateMergeKeys } = require("./candidate-entity-identity-service.js");
const { canMergeCandidates, mergeCandidates } = require("./candidate-utils.js");
const { applyUsCompanyCandidateCommand, CANDIDATE_COMMAND } = require("./candidate-aggregate.js");

// Snapshot omission cannot retire a persisted candidate. Keep absorbed records
// with an explicit terminal transition and a reference to their survivor.
function mergeCandidateSnapshot(next = [], previous = [], maxCandidates = 100, retainOutsideWindow = null) {
  const all = [...previous, ...next];
  const active = all.filter((candidate) => !candidate.mergedIntoCandidateId);
  const merged = mergeCandidates(active, [], Math.max(1, active.length));
  const limit = Math.max(1, Number(maxCandidates) || 100);
  // Resolve duplicates before selecting work so a retry never revives a merged record.
  const selected = merged.filter((candidate, index) => index < limit || retainOutsideWindow?.(candidate));
  const selectedIds = new Set(selected.map(item => item.id));
  const index = createCandidateMatchIndex(selected, candidateMergeKeys);
  const retained = new Map();
  for (const candidate of all) {
    if (!candidate.id || selectedIds.has(candidate.id)) continue;
    if (candidate.mergedIntoCandidateId) {
      retained.set(candidate.id, candidate);
      continue;
    }
    const survivor = selected[index.findIndex(candidate, canMergeCandidates)];
    if (!survivor) continue; // A capacity limit is not evidence of duplication.
    if (["published_new", "linked_existing"].includes(candidate.status) || /^archived/.test(candidate.status || "")) {
      retained.set(candidate.id, candidate);
      continue;
    }
    const result = applyUsCompanyCandidateCommand(candidate, {
      type: CANDIDATE_COMMAND.ARCHIVE_LOW_CONFIDENCE,
      actor: "US radar candidate merge",
      reason: `重复融资候选已合并至 ${survivor.id}，保留原始材料供追溯。`
    });
    if (!result.ok) throw new Error(result.error);
    retained.set(candidate.id, {
      ...result.candidate,
      mergedIntoCandidateId: survivor.id,
      enrichmentStatus: "skipped_duplicate",
      enrichmentStartedAt: "",
      enrichmentRunId: "",
      enrichmentNextRetryAt: "",
      ingestNextRetryAt: ""
    });
  }
  return [...selected, ...retained.values()];
}

module.exports = { mergeCandidateSnapshot };
