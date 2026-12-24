"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { withHardTimeout } = require("../shared/hard-timeout.js");

test("hard timeout returns completed work and preserves original failures", async () => {
  assert.equal(await withHardTimeout(async () => "ok", 50, "timeout"), "ok");
  await assert.rejects(
    withHardTimeout(async () => { throw new Error("failed"); }, 50, "timeout"),
    /failed/
  );
});

test("hard timeout rejects non-cooperative work and records the timeout hook", async () => {
  let timedOut = 0;
  await assert.rejects(
    withHardTimeout(() => new Promise(() => {}), 1, "bounded", {
      code: "BOUNDED_TIMEOUT",
      onTimeout: () => { timedOut += 1; }
    }),
    (error) => error.code === "BOUNDED_TIMEOUT" && error.message === "bounded"
  );
  assert.equal(timedOut, 1);
});
