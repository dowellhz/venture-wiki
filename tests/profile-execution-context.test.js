"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createProfileExecutionRequest } = require("../shared/profile-execution-context.js");

test("profile execution contract rejects legacy meta shape and propagates cancellation", () => {
  const controller = new AbortController();
  assert.throws(() => createProfileExecutionRequest({ meta: { signal: controller.signal } }), /requires context/);
  const request = createProfileExecutionRequest({ context: { signal: controller.signal, taskId: "task" } });
  assert.equal(request.context.signal, controller.signal);
  controller.abort(new Error("cancelled"));
  assert.throws(() => createProfileExecutionRequest(request), /cancelled/);
});
