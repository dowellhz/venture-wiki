"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryApprovalPipeline } = require("../entry/entry-approval-pipeline.js");
const { throwIfAborted } = require("../shared/retry.js");
test("approval checks cancellation before each next stage", async () => {
  const controller = new AbortController();
  let preparations = 0;
  const pipeline = createEntryApprovalPipeline({
    prepareApprovalContent: async () => { preparations++; controller.abort(new Error("cancelled")); return {}; },
    evaluateApprovalQualityGate: async () => assert.fail("must not advance after cancellation")
  });
  const context = { options: { executionContext: { signal: controller.signal } } };
  await assert.rejects(pipeline.execute(context), /cancelled/);
  assert.equal(preparations, 1);
  await assert.rejects(pipeline.execute(context), /cancelled/);
  assert.equal(preparations, 1, "already cancelled execution performs no stage");
});
test("shared cancellation guard supports native and minimal signals", () => {
  throwIfAborted(); throwIfAborted({ aborted: false });
  assert.throws(() => throwIfAborted({ aborted: true }), { name: "AbortError" });
  const controller = new AbortController(), reason = new Error("cancelled"); controller.abort(reason);
  assert.throws(() => throwIfAborted(controller.signal), value => value === reason);
});
