"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseArgs,
  runCanary
} = require("../scripts/run-content-connection-canary.js");
const { Result } = require("../shared/result.js");

test("content connection canary CLI is dry-run by default and clamps batch size", () => {
  assert.deepEqual(parseArgs([
    "--limit", "999",
    "--recent-days", "999",
    "--scope", "paper",
    "--expected-commit", "abc123"
  ]), {
    execute: false,
    limit: 20,
    recentDays: 365,
    scope: "paper",
    expectedCommit: "abc123"
  });
});

test("content connection canary CLI uses separate preview and execute paths", async () => {
  const calls = [];
  const output = [];
  const service = {
    previewConnectionCanary: async (options) => {
      calls.push({ method: "preview", options });
      return Result.ok({ dryRun: true, metrics: { selectedEntries: 2 } });
    },
    runConnectionCanary: async (options) => {
      calls.push({ method: "execute", options });
      return Result.ok({ dryRun: false, metrics: { selectedEntries: 2 } });
    }
  };

  await runCanary({
    service,
    options: parseArgs(["--limit", "2"]),
    output: (value) => output.push(value)
  });
  await runCanary({
    service,
    options: parseArgs(["--execute", "--limit", "2"]),
    output: (value) => output.push(value)
  });

  assert.deepEqual(calls.map((call) => call.method), ["preview", "execute"]);
  assert.equal(JSON.parse(output[0]).dryRun, true);
  assert.equal(JSON.parse(output[1]).dryRun, false);
});
