"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { candidateSourceCheckpointPatch, validateCandidateSourceCheckpointPatch } = require("../shared/radar-candidate-source-checkpoint.js");
const digest = "a".repeat(64);
const ref = `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`;
const source = { sourceTextRef: ref, sourceTextSnapshot: { version: 1, ref, digest, byteSize: 100 },
  sourceTextTruncated: false, manualEvidenceEvaluationStatus: "pending", manualEvidenceUrls: [] };
test("source checkpoint keeps only source fields and rejects state or identity mutations", () => {
  assert.deepEqual(candidateSourceCheckpointPatch({ ...source, autoIngestTaskId: "original", workflow: {} }).patch, source);
  for (const patch of [{ ...source, workflow: {} }, { ...source, sourceTextRef: "other" }, { ...source, sourceTextTruncated: true },
    { ...source, manualEvidenceEvaluationStatus: "succeeded" }, { ...source, sourceTextSnapshot: { ...source.sourceTextSnapshot, byteSize: 0 } }]) {
    assert.equal(validateCandidateSourceCheckpointPatch(patch).ok, false);
  }
});
