const { createPatchInputBinding } = require("../quality/wiki-lint-patch-input-binding.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { applyStoredRemediationPatch } = require("../quality/wiki-lint-remediation-apply-service.js");

test("applyStoredRemediationPatch applies queued remediation patch", async () => {
  let state = {
    entries: [{ id: "entry1", summary: "旧摘要", sections: {} }],
    lintFindings: [{
      id: "finding1",
      status: "awaiting_review",
      targetId: "entry1",
      category: "company_field_gap",
      detail: { remediation: { patch: { targetId: "entry1", operations: [{ op: "replace", path: "summary", before: "旧摘要", after: "新摘要" }] } } }
    }],
    lintExecutions: []
  };
  state.lintFindings[0].detail.remediation.patch.inputBinding = createPatchInputBinding(state.entries[0]);
  const audits = [];
  const result = await applyStoredRemediationPatch({
    payload: { findingId: "finding1", actor: "test" },
    read: async () => state,
    write: async (next) => { state = next; },
    auditRecord: async (type, detail) => audits.push({ type, detail }),
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-07-05T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].summary, "新摘要");
  assert.equal(state.lintFindings[0].status, "resolved");
  assert.equal(state.lintExecutions[0].stage, "applied");
  assert.equal(audits[0].type, "wiki.lint.remediation.apply");
});

test("applyStoredRemediationPatch records stale patch failure", async () => {
  let state = {
    entries: [{ id: "entry1", summary: "当前摘要", sections: {} }],
    lintFindings: [{
      id: "finding1",
      status: "awaiting_review",
      targetId: "entry1",
      category: "company_field_gap",
      detail: { remediation: { patch: { targetId: "entry1", operations: [{ op: "replace", path: "summary", before: "旧摘要", after: "新摘要" }] } } }
    }],
    lintExecutions: []
  };
  state.lintFindings[0].detail.remediation.patch.inputBinding = createPatchInputBinding(state.entries[0]);
  const result = await applyStoredRemediationPatch({
    payload: { findingId: "finding1" },
    read: async () => state,
    write: async (next) => { state = next; },
    id: (prefix) => `${prefix}_2`,
    now: () => "2026-07-05T00:00:00.000Z"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /before mismatch/);
  assert.equal(state.lintFindings[0].status, "awaiting_review");
  assert.equal(state.lintFindings[0].detail.lastErrorType, "remediation");
  assert.equal(state.lintExecutions[0].status, "failed");
});

test("targeted manual repair commits only the observed finding and preserves original state on conflict", async () => {
  const original = { lintFindings: [{ id: "f", targetType: "entry", targetId: "e", status: "awaiting_review",
    detail: { remediation: { patch: { targetId: "e", operations: [{ op: "set", path: "summary", after: "new" }] } } } }] };
  original.lintFindings[0].detail.remediation.patch.inputBinding = createPatchInputBinding({ id: "e", summary: "original" });
  let writes = 0;
  const result = await applyStoredRemediationPatch({ payload: { findingId: "f" }, read: async () => original,
    readTarget: async () => ({ entries: [{ id: "e", entryRevision: 7, summary: "original" }] }),
    write: async () => assert.fail("whole-state write is forbidden"), writeTarget: async input => {
      writes++;
      assert.equal(input.expectedRevision, 7);
      assert.deepEqual(input.expectedFinding, original.lintFindings[0]);
      assert.equal(input.state.entries[0].summary, "new");
      assert.equal(input.remediationOutcome.finding.status, "resolved");
      assert.equal(input.remediationOutcome.execution.targetId, "e");
      return { ok: false, code: "LINT_REPAIR_FINDING_CONFLICT" };
    } });
  assert.equal(result.code, "LINT_REPAIR_FINDING_CONFLICT");
  assert.equal(original.lintFindings[0].status, "awaiting_review");
  assert.equal(writes, 1);
});
test("manual patch of an independent audit remains open for re-audit and is not repeated after resolution", async () => {
  const finding = { id: "lint_fact_audit_e", targetType: "entry", targetId: "e", status: "awaiting_review",
    detail: { auditProjection: { jobId: "j", inputRevision: "input", reviewVersion: 2 },
      remediation: { patch: { targetId: "e", operations: [{ op: "set", path: "summary", after: "new" }] } } } };
  finding.detail.remediation.patch.inputBinding = createPatchInputBinding({ id: "e", summary: "original" });
  const deps = { payload: { findingId: finding.id }, read: async () => ({ lintFindings: [finding] }),
    readTarget: async () => ({ entries: [{ id: "e", entryRevision: 7, summary: "original" }] }),
    writeTarget: async input => {
      assert.equal(input.remediationOutcome.finding.status, "open");
      assert.equal(input.remediationOutcome.finding.detail.auditProjection.reviewVersion, 3);
      assert.equal(input.remediationOutcome.finding.detail.remediationApplied.requiresReaudit, true);
      return { ok: true, entryRevision: 8 };
    } };
  assert.equal((await applyStoredRemediationPatch(deps)).state.entries[0].entryRevision, 8);
  finding.status = "resolved";
  assert.equal((await applyStoredRemediationPatch({ ...deps, readTarget: async () => assert.fail("resolved finding should skip") })).skipped, true);
});

test("legacy manual patch is retained with a reprepare error and cannot overwrite the current body", async () => {
  let state = { entries: [{ id: "e", summary: "current" }], lintFindings: [{ id: "f", targetId: "e", status: "open",
    detail: { remediation: { patch: { targetId: "e", operations: [{ op: "set", path: "summary", after: "stale" }] } } } }] };
  const result = await applyStoredRemediationPatch({ payload: { findingId: "f" }, read: async () => state,
    write: async next => { state = next; } });
  assert.equal(result.code, "LINT_REPAIR_BINDING_REQUIRED");
  assert.equal(state.entries[0].summary, "current");
  assert.equal(state.lintFindings[0].status, "open");
  assert.equal(state.lintFindings[0].detail.remediation.patch.operations[0].after, "stale");
  assert.equal(state.lintExecutions[0].status, "failed");
});
