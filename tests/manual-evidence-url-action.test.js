"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceUrlAction } = require("../radar-company/manual-evidence-url-action.js");
test("manual evidence action uses owned work context instead of payload execution capabilities", async () => {
  const owned = { modelCallBudget: { marker: "server" } }; const signal = new AbortController().signal;
  const action = createManualEvidenceUrlAction({ getEditableRuntimeConfig: value => value, getRuntimeCrawlerConfig: () => ({}),
    manualEvidenceWorkService: { run: async (id, operation, execution) => {
      assert.equal(id, "c"); assert.equal(execution.signal, signal); return operation({ id }, owned);
    } }, manualEvidenceUrlService: { supplementCandidateEvidence: async (candidate, _input, _config, context) => {
      assert.equal(context, owned); return { ok: true, candidate, pages: [], ready: true };
    } }, audit: { record: async () => {} }, getStatus: async () => ({ status: "visible" }) });
  assert.equal((await action({ candidateId: "c", context: { modelCallBudget: "forged" } }, { signal })).ok, true);
});
test("manual evidence action returns ownership failures without a success audit", async () => {
  const failure = { ok: false, error: "lease lost" };
  const action = createManualEvidenceUrlAction({ getEditableRuntimeConfig: value => value, getRuntimeCrawlerConfig: () => ({}),
    manualEvidenceWorkService: { run: async () => failure }, audit: { record: async () => assert.fail("no success audit") },
    getStatus: async () => assert.fail("no success status") });
  assert.equal(await action({ candidateId: "c" }), failure);
});
test("manual evidence action preserves committed success when its audit fails", async () => {
  const action = createManualEvidenceUrlAction({ getEditableRuntimeConfig: value => value, getRuntimeCrawlerConfig: () => ({}),
    manualEvidenceWorkService: { run: async () => ({ ok: true, pages: [], ready: true }) },
    audit: { record: async () => { throw new Error("audit unavailable"); } }, getStatus: async () => ({}) });
  const result = await action({ candidateId: "c" });
  assert.equal(result.ok, true); assert.equal(result.warnings[0].code, "MANUAL_EVIDENCE_ACTION_AUDIT_UNCONFIRMED");
});
test("committed evidence receipt survives status refresh failure and does not repeat work", async () => {
  const receipt = { id: "lease:3", outcome: "ready_for_ingest" }; let calls = 0;
  const action = createManualEvidenceUrlAction({ getEditableRuntimeConfig: value => value, getRuntimeCrawlerConfig: () => ({}),
    manualEvidenceWorkService: { run: async () => { calls++; return { ok: true, pages: [], ready: true, receipt }; } },
    audit: { record: async () => {} }, getStatus: async () => { throw new Error("status database unavailable"); } });
  const result = await action({ candidateId: "c" });
  assert.equal(result.ok, true); assert.equal(result.candidateId, "c"); assert.deepEqual(result.receipt, receipt);
  assert.equal(calls, 1); assert.equal(result.warnings[0].code, "MANUAL_EVIDENCE_STATUS_REFRESH_FAILED");
});
test("status data cannot overwrite the committed action result", async () => {
  const action = createManualEvidenceUrlAction({ getEditableRuntimeConfig: value => value, getRuntimeCrawlerConfig: () => ({}),
    manualEvidenceWorkService: { run: async () => ({ ok: true, pages: [], ready: true, receipt: { id: "current" } }) },
    audit: { record: async () => {} }, getStatus: async () => ({ ok: false, receipt: { id: "stale" } }) });
  const result = await action({ candidateId: "c" });
  assert.equal(result.ok, true); assert.equal(result.receipt.id, "current");
});
test("saved assessment failure is reported as a retained source awaiting bounded processing", async () => {
  const action = createManualEvidenceUrlAction({ getEditableRuntimeConfig: value => value, getRuntimeCrawlerConfig: () => ({}),
    manualEvidenceWorkService: { run: async () => ({ ok: true, pages: [], ready: false,
      evaluation: { status: "failed", error: "503" }, receipt: { outcome: "saved_evaluation_failed" } }) },
    audit: { record: async () => {} }, getStatus: async () => ({}) });
  const result = await action({ candidateId: "c" });
  assert.equal(result.ok, true); assert.match(result.message, /来源已保存.*评估失败.*503/);
  assert.match(result.message, /剩余预算和重试上限/);
});

test("budget and history failures report saved sources without promising automatic retry", async () => {
  for (const code of ["MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED", "RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED"]) {
    const action = createManualEvidenceUrlAction({ getEditableRuntimeConfig: value => value, getRuntimeCrawlerConfig: () => ({}),
      manualEvidenceWorkService: { run: async () => ({ ok: true, pages: [], ready: false,
        evaluation: { status: "failed", code, error: "requires review" }, receipt: { outcome: "saved_evaluation_failed" } }) },
      audit: { record: async () => {} }, getStatus: async () => ({}) });
    const result = await action({ candidateId: "c" });
    assert.equal(result.ok, true); assert.match(result.message, /来源已保存.*自动处理已停止/);
    assert.doesNotMatch(result.message, /系统将.*继续处理/);
  }
});
