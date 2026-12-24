"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { observeModelCall } = require("../shared/model-call-observation.js");
test("model observation retains bounded sync and async failures without changing successful values", async () => {
  const context = {};
  assert.equal((await observeModelCall(context, "OK", () => 42)).value, 42);
  for (let index = 0; index < 35; index++) {
    const failure = await observeModelCall(context, "FAILED", index % 2
      ? async () => { throw new Error("offline"); } : () => { throw new Error("offline"); });
    assert.equal(failure.isFail(), true);
  }
  assert.equal(context.modelCallWarnings.length, 32);
  assert.equal(context.modelCallWarnings[31].omittedWarnings, 3);
});

test("model result warnings include unconfirmed settlement Results without duplicate diagnostics", () => {
  const { recordModelResultWarnings } = require("../shared/model-call-observation.js");
  const context = {};
  recordModelResultWarnings(context, { modelCallWarnings: [{ code: "MODEL_USAGE_RECORD_FAILED" }], budgetSettlement: { ok: false } });
  assert.deepEqual(context.modelCallWarnings.map(w => w.code), ["MODEL_USAGE_RECORD_FAILED", "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED"]);
  const deduped = {};
  recordModelResultWarnings(deduped, { modelCallWarnings: [{ code: "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED" }], budgetSettlement: { ok: false } });
  assert.equal(deduped.modelCallWarnings.length, 1);
});
