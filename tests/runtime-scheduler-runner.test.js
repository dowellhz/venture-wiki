"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { runNamedSchedulers } = require("../scripts/runtime-scheduler-runner.js");

test("named scheduler runner reports each failed owner without hiding successful peers", async () => {
  const calls = [];
  await assert.rejects(
    runNamedSchedulers([
      { name: "healthy", runIfDue: async () => calls.push("healthy") },
      { name: "corpus-frontier", runIfDue: async () => { throw Object.assign(new Error("cursor unavailable"), { code: "CURSOR_MISSING" }); } }
    ]),
    (error) => {
      assert.equal(error.code, "RUNTIME_SCHEDULER_RUN_FAILED");
      assert.match(error.message, /corpus-frontier/);
      assert.match(error.message, /CURSOR_MISSING: cursor unavailable/);
      assert.deepEqual(error.failures, [{
        name: "corpus-frontier",
        code: "CURSOR_MISSING",
        message: "cursor unavailable"
      }]);
      return true;
    }
  );
  assert.deepEqual(calls, ["healthy"]);
});

test("named scheduler runner returns a stable completion summary", async () => {
  const result = await runNamedSchedulers([{ name: "one", runIfDue: async () => {} }]);
  assert.deepEqual(result, { ok: true, completed: 1 });
});
