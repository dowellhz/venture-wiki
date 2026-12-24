const assert = require("node:assert/strict");
const test = require("node:test");

test("radar risk gate propagates a failed ownership test without running database or production commands", async () => {
  const { runDataConsistencyRiskGate } = await import("../scripts/data-consistency-risk-gate.mjs");
  const commands = [];
  const result = await runDataConsistencyRiskGate({
    files: ["storage/postgres/postgres-entry-commit-store.js"], runTests: true,
    runCommand: async step => { commands.push(step); return { status: 1 }; }
  });
  assert.equal(result.requiresReview, true);
  assert.equal(result.ok, false);
  assert.equal(result.tests.ran, true);
  assert.equal(commands.length, 1);
  assert.ok(commands[0].args.includes("tests/postgres-entry-commit-store.test.js"));
  assert.ok(commands[0].args.slice(1).every(file => file.startsWith("tests/")));
});

test("data consistency risk gate runs focused tests for matched high-risk files", async () => {
  const {
    parseArgs,
    runDataConsistencyRiskGate
  } = await import("../scripts/data-consistency-risk-gate.mjs");
  const options = parseArgs([
    "--file", "quality/data-accuracy-audit-service.js",
    "--run-tests"
  ], {});
  const commands = [];

  const result = await runDataConsistencyRiskGate({
    ...options,
    runCommand: async (step) => {
      commands.push(step);
      return { status: 0 };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.requiresReview, true);
  assert.equal(result.tests.ran, true);
  assert.deepEqual(commands.map((step) => step.name), ["data-consistency-risk-tests"]);
  assert.equal(commands[0].command, process.execPath);
  assert.ok(commands[0].args.includes("tests/data-accuracy-audit-service.test.js"));
  assert.ok(commands[0].args.includes("tests/us-company-evidence-adapter.test.js"));
});

test("data consistency risk gate passes without running tests when no risk matches", async () => {
  const { runDataConsistencyRiskGate } = await import("../scripts/data-consistency-risk-gate.mjs");
  const commands = [];

  const result = await runDataConsistencyRiskGate({
    files: ["frontend/app.js"],
    runTests: true,
    runCommand: async (step) => {
      commands.push(step);
      return { status: 0 };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.requiresReview, false);
  assert.equal(result.tests.ran, false);
  assert.deepEqual(commands, []);
});

test("data consistency risk gate can fail on unreviewed risk without focused tests", async () => {
  const { runDataConsistencyRiskGate } = await import("../scripts/data-consistency-risk-gate.mjs");

  const result = await runDataConsistencyRiskGate({
    files: ["entry/source-link-legacy-normalizer.js"],
    runTests: false,
    failOnRisk: true
  });

  assert.equal(result.ok, false);
  assert.equal(result.requiresReview, true);
  assert.equal(result.tests.ran, false);
});

test("data consistency risk gate collects changed files from git commands", async () => {
  const { collectChangedFiles } = await import("../scripts/data-consistency-risk-gate.mjs");
  const calls = [];

  const files = collectChangedFiles({
    baseRef: "origin/main",
    includeHead: true,
    runCommand: (step) => {
      calls.push(step.args.join(" "));
      if (step.args[0] === "diff" && step.args.includes("origin/main...HEAD")) {
        return { status: 0, stdout: "scripts/legacy-data-governance-observe.mjs\n" };
      }
      if (step.args[0] === "diff-tree") {
        return { status: 0, stdout: "us-company/enrichment/evidence-service.js\n" };
      }
      return { status: 0, stdout: "" };
    }
  });

  assert.ok(calls.some((item) => item.includes("origin/main...HEAD")));
  assert.ok(calls.some((item) => item.startsWith("diff-tree")));
  assert.deepEqual(files, [
    "scripts/legacy-data-governance-observe.mjs",
    "us-company/enrichment/evidence-service.js"
  ]);
});
