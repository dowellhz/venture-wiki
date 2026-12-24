"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lockLintRemediationFinding, saveLintRemediationOutcome } = require("../storage/postgres/quality/postgres-lint-remediation-outcome.js");
test("remediation finding lock compares the whole stored patch and review state", async () => {
  const expected = { id: "f", targetType: "entry", targetId: "e", status: "open", detail: { patch: "old" } };
  const client = value => ({ query: async () => ({ rows: value ? [{ data: value }] : [] }) });
  assert.equal((await lockLintRemediationFinding(client(expected), expected, "e")).ok, true);
  for (const value of [null, { ...expected, status: "resolved" }, { ...expected, detail: { patch: "new" } }]) {
    assert.equal((await lockLintRemediationFinding(client(value), expected, "e")).code, "LINT_REPAIR_FINDING_CONFLICT");
  }
});
test("remediation outcome cannot report success for unacknowledged or conflicting execution rows", async () => {
  const expected = { id: "f", targetType: "entry", targetId: "e" };
  const outcome = { finding: { ...expected, status: "resolved" }, execution: { id: "x", findingId: "f", targetId: "e" } };
  const calls = [];
  assert.equal((await saveLintRemediationOutcome({ query: async sql => {
    calls.push(sql); return { rows: sql.startsWith("UPDATE") ? [{ id: "f" }] : [] };
  } }, outcome, expected)).code, "LINT_REPAIR_FINDING_CONFLICT");
  assert.equal(calls.length, 2);
});
