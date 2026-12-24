"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { remediationJobId } = require("../quality/wiki-lint-remediation-chain.js");
const { checkRemediationExecutionChain } = require("../storage/postgres/quality/postgres-remediation-execution-guard.js");
test("repair execution enforces database time and does not invert the marker/job row-lock order", async () => {
  const payload = { entryId: "e", findingId: "f", targetField: "summary", businessTaskId: "original", inputRevision: "a".repeat(64),
    attempt: 2, retryLimit: 3, retryDeadline: "2026-09-30T00:00:00.000Z", notBefore: "2026-09-29T01:05:00.000Z" };
  payload.retryOfJobId = remediationJobId({ ...payload, attempt: 1 });
  const jobId = remediationJobId(payload);
  const chain = { version: 1, ...payload, rootJobId: payload.retryOfJobId, headJobId: jobId, startedAt: "2026-09-29T00:00:00.000Z" };
  for (const [now, code] of [["2026-09-29T01:04:59.000Z", "REMEDIATION_NOT_DUE"],
    ["2026-09-29T01:05:00.000Z", undefined], [payload.retryDeadline, "REMEDIATION_DEADLINE_EXCEEDED"], ["invalid", "REMEDIATION_HISTORY_REQUIRED"]]) {
    const result = await checkRemediationExecutionChain({ query: async sql => {
      assert.match(sql, /clock_timestamp\(\)/);
      assert.doesNotMatch(sql, /FOR (UPDATE|SHARE)/);
      return { rows: [{ value: chain, now }] };
    } }, jobId, payload);
    assert.equal(result.code, code);
    assert.equal(result.ok, code === undefined);
  }
  assert.equal((await checkRemediationExecutionChain({ query: async () => ({ rows: [] }) }, jobId, payload)).code, "REMEDIATION_HISTORY_REQUIRED");
});


test("migrated repair execution verifies the retired origin and uses time after that read", async () => {
  const { remediationChainKey } = require("../quality/wiki-lint-remediation-chain.js");
  const payload = { entryId: "e", findingId: "f", targetField: "sections.CEO", lineageTargetField: "sections.创始团队", businessTaskId: "b",
    inputRevision: "a".repeat(64), attempt: 2, retryLimit: 3, retryDeadline: "2026-09-30T00:00:00.000Z", notBefore: "2026-09-29T00:05:00.000Z" };
  payload.retryOfJobId = remediationJobId({ ...payload, attempt: 1 });
  const id = remediationJobId(payload);
  const chain = { version: 1, ...payload, rootJobId: payload.retryOfJobId, headJobId: id, startedAt: "2026-09-29T00:00:00.000Z",
    targetMigration: { from: payload.lineageTargetField, to: payload.targetField, afterAttempt: 1, previousHeadJobId: payload.retryOfJobId } };
  const origin = { ...chain, targetField: payload.lineageTargetField, attempt: 1, headJobId: payload.retryOfJobId,
    migratedToField: payload.targetField, migratedToChainKey: remediationChainKey(payload) };
  for (const [value, now, code] of [[origin, "2026-09-29T00:06:00.000Z", undefined],
    [{ ...origin, retryLimit: 99 }, "2026-09-29T00:06:00.000Z", "REMEDIATION_HISTORY_REQUIRED"],
    [undefined, "2026-09-29T00:06:00.000Z", "REMEDIATION_HISTORY_REQUIRED"],
    [origin, payload.retryDeadline, "REMEDIATION_DEADLINE_EXCEEDED"]]) {
    let reads = 0;
    const result = await checkRemediationExecutionChain({ query: async sql => {
      assert.doesNotMatch(sql, /FOR (UPDATE|SHARE)/);
      return { rows: [{ value: ++reads === 1 ? chain : value, now: reads === 1 ? "2026-09-29T00:06:00.000Z" : now }] };
    } }, id, payload);
    assert.equal(result.code, code); assert.equal(result.ok, code === undefined);
  }
});
