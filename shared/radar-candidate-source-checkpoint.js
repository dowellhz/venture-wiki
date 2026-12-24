"use strict";
const { Result } = require("./result.js");
const MANUAL_EVIDENCE_WORK_PURPOSE = "evaluate_manual_evidence";
const fields = ["sourceTextRef", "sourceTextSnapshot", "sourceTextTruncated", "manualEvidenceEvaluationStatus", "manualEvidenceUrls"];
function candidateSourceCheckpointPatch(candidate = {}) {
  const patch = Object.fromEntries(fields.map(field => [field, candidate[field]]));
  return validateCandidateSourceCheckpointPatch(patch);
}
function validateCandidateSourceCheckpointPatch(patch) {
  const snapshot = patch?.sourceTextSnapshot;
  if (!patch || Object.keys(patch).some(key => !fields.includes(key)) || snapshot?.version !== 1
    || !/^[a-f0-9]{64}$/.test(snapshot.digest || "") || snapshot.ref !== patch.sourceTextRef
    || !new RegExp(`^financing-radar-sources/[a-f0-9]{24}-${snapshot.digest}\\.txt$`).test(snapshot.ref || "")
    || !Number.isSafeInteger(snapshot.byteSize) || snapshot.byteSize < 1 || snapshot.byteSize > 16 * 1024 * 1024
    || patch.sourceTextTruncated !== false || patch.manualEvidenceEvaluationStatus !== "pending"
    || !Array.isArray(patch.manualEvidenceUrls) || patch.manualEvidenceUrls.length > 20) {
    return Result.fail("补充来源阶段引用无效", { code: "RADAR_SOURCE_CHECKPOINT_INVALID" });
  }
  return Result.ok({ patch: structuredClone(patch) });
}
module.exports = { MANUAL_EVIDENCE_WORK_PURPOSE, candidateSourceCheckpointPatch, validateCandidateSourceCheckpointPatch };
