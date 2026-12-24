"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { remediationChainKey, remediationJobId, validateRemediationChain } = require("../quality/wiki-lint-remediation-chain.js");
function fixture(attempt = 1) {
  const payload = { entryId: "e", findingId: "f", targetField: "summary", businessTaskId: "original", inputRevision: "a".repeat(64),
    attempt, retryLimit: 3, retryDeadline: "2026-09-30T00:00:00.000Z", notBefore: attempt === 1 ? "" : "2026-09-29T01:05:00.000Z" };
  payload.retryOfJobId = attempt === 1 ? "" : remediationJobId({ ...payload, attempt: attempt - 1 });
  const jobId = remediationJobId(payload);
  return { jobId, payload, chain: { version: 1, ...payload, rootJobId: remediationJobId({ ...payload, attempt: 1 }), headJobId: jobId,
    startedAt: "2026-09-29T00:00:00.000Z" } };
}
test("repair chain validates stable root, current attempt, predecessor and frozen versions", () => {
  for (const attempt of [1, 2, 3]) {
    const input = fixture(attempt);
    assert.equal(validateRemediationChain(input).ok, true);
    for (const patch of [{ attempt: attempt + 1 }, { retryLimit: 99 }, { retryOfJobId: "other" }, { targetField: "sections.CEO" },
      { inputRevision: "b".repeat(64) }, { retryDeadline: "2026-10-01T00:00:00.000Z" }, { notBefore: "2026-09-29T00:01:00.000Z" }]) {
      assert.equal(validateRemediationChain({ ...input, payload: { ...input.payload, ...patch } }).code, "REMEDIATION_HISTORY_REQUIRED");
    }
    for (const patch of [{ headJobId: "other" }, { rootJobId: "other" }, { startedAt: "" }, { startedAt: "2026-09-20T00:00:00.000Z" }]) {
      assert.equal(validateRemediationChain({ ...input, chain: { ...input.chain, ...patch } }).ok, false);
    }
  }
  assert.equal(validateRemediationChain({ ...fixture(), payload: null }).ok, false);
  assert.equal(validateRemediationChain({ ...fixture(), chain: null }).ok, false);
});
test("repair identity cannot get a fresh root by changing input or an execution job ID", () => {
  const input = fixture();
  assert.equal(remediationChainKey(input.payload), remediationChainKey({ ...input.payload, inputRevision: "b".repeat(64), attempt: 2 }));
  assert.equal(remediationJobId(input.payload), remediationJobId({ ...input.payload, inputRevision: "b".repeat(64) }));
  assert.equal(validateRemediationChain({ ...input, jobId: "generic-retry-job" }).ok, false);
  assert.notEqual(remediationChainKey(input.payload), remediationChainKey({ ...input.payload, targetField: "sections.CEO" }));
});
