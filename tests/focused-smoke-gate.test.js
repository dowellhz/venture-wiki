"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("focused smoke gate maps P1 gates to executable test files", async () => {
  const { FOCUSED_SMOKE_GATES, readOptions, runFocusedSmokeGate } = await import("../scripts/smoke-focused-test-gate.mjs");
  const calls = [];

  const options = readOptions(["--gate", "qa-entry-question-journey", "--json"], {});
  const result = runFocusedSmokeGate(options, {
    runCommand(command) {
      calls.push(command);
      return { status: 0 };
    }
  });

  assert.equal(options.json, true);
  assert.equal(result.ok, true);
  assert.deepEqual(calls[0], ["node", "--test", ...FOCUSED_SMOKE_GATES["qa-entry-question-journey"]]);
});

test("focused smoke gate rejects unknown gates", async () => {
  const { runFocusedSmokeGate } = await import("../scripts/smoke-focused-test-gate.mjs");

  const result = runFocusedSmokeGate({ gate: "missing-gate" }, {
    runCommand() {
      throw new Error("unknown gate must not run");
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /unknown focused smoke gate/);
});
