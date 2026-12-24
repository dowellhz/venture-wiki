const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("release readiness builds default local gate without smoke", async () => {
  const {
    parseArgs,
    buildReleaseReadinessSteps
  } = await import("../scripts/release-readiness-check.mjs");

  const options = parseArgs([], {});
  const steps = buildReleaseReadinessSteps(options);

  assert.deepEqual(steps.map((step) => step.name), ["syntax", "lint", "unit"]);
  assert.equal(steps[2].args[1], "test:fast");
});

test("release readiness post-deploy gate includes smoke and legacy governance", async () => {
  const {
    parseArgs,
    buildReleaseReadinessSteps
  } = await import("../scripts/release-readiness-check.mjs");

  const options = parseArgs([
    "--skip-syntax",
    "--skip-lint",
    "--skip-unit",
    "--smoke",
    "--legacy-governance",
    "--url", "https://wiki.example",
    "--password", "fixture-smoke-password",
    "--legacy-max-repairable", "0"
  ], {});
  const steps = buildReleaseReadinessSteps(options);

  assert.deepEqual(steps.map((step) => step.name), ["smoke:p0", "legacy-governance"]);
  assert.equal(steps[0].command, process.execPath);
  assert.deepEqual(steps[0].args, ["scripts/smoke-suite-matrix.mjs", "--tier", "p0", "--mode", "fast", "--run", "--strict", "--implemented-only"]);
  assert.equal(steps[0].env.WIKI_SMOKE_URL, "https://wiki.example");
  assert.equal(steps[0].env.WIKI_SMOKE_PASSWORD, "fixture-smoke-password");
  assert.ok(steps[1].args.includes("--max-repairable"));
  assert.ok(steps[1].args.includes("0"));
});

test("release readiness smoke gate can target an explicit smoke tier", async () => {
  const {
    parseArgs,
    buildReleaseReadinessSteps
  } = await import("../scripts/release-readiness-check.mjs");

  const options = parseArgs([
    "--skip-syntax",
    "--skip-lint",
    "--skip-unit",
    "--smoke",
    "--smoke-tier", "p0",
    "--allow-smoke-without-password"
  ], {});
  const steps = buildReleaseReadinessSteps(options);

  assert.deepEqual(steps.map((step) => step.name), ["smoke:p0"]);
  assert.deepEqual(steps[0].args, ["scripts/smoke-suite-matrix.mjs", "--tier", "p0", "--mode", "fast", "--run", "--strict", "--implemented-only"]);
});

test("release readiness extended smoke selects real P1 and P2 e2e commands", async () => {
  const { parseArgs, buildReleaseReadinessSteps } = await import("../scripts/release-readiness-check.mjs");
  const options = parseArgs([
    "--skip-syntax",
    "--skip-lint",
    "--skip-unit",
    "--smoke",
    "--smoke-tier", "p1,p2",
    "--smoke-mode", "e2e",
    "--password", "secret"
  ], {});
  const steps = buildReleaseReadinessSteps(options);
  assert.deepEqual(steps[0].args, [
    "scripts/smoke-suite-matrix.mjs",
    "--tier", "p1,p2",
    "--mode", "e2e",
    "--run",
    "--strict",
    "--implemented-only"
  ]);
});

test("release readiness smoke gate loads smoke env file before validation", async () => {
  const { parseArgs, runReleaseReadiness } = await import("../scripts/release-readiness-check.mjs");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-smoke-env-"));
  const smokeEnvFile = path.join(tempDir, ".env.smoke.local");
  fs.writeFileSync(smokeEnvFile, [
    "WIKI_SMOKE_USERNAME=smoke-admin",
    "WIKI_SMOKE_PASSWORD=smoke-secret",
    "WIKI_SMOKE_URL=http://127.0.0.1:1234"
  ].join("\n"));
  const previousEnv = {
    WIKI_SMOKE_USERNAME: process.env.WIKI_SMOKE_USERNAME,
    WIKI_SMOKE_PASSWORD: process.env.WIKI_SMOKE_PASSWORD,
    WIKI_SMOKE_URL: process.env.WIKI_SMOKE_URL
  };
  const options = parseArgs([
    "--skip-syntax",
    "--skip-lint",
    "--skip-unit",
    "--smoke",
    "--smoke-env-file", smokeEnvFile
  ], {});
  const executed = [];

  try {
    const result = await runReleaseReadiness({
      ...options,
      runCommand: async (step) => {
        executed.push(step);
        return { status: 0 };
      }
    });

    assert.equal(result.ok, true);
    assert.deepEqual(executed.map((step) => step.name), ["smoke:p0"]);
    assert.equal(executed[0].env.WIKI_SMOKE_USERNAME, "smoke-admin");
    assert.equal(executed[0].env.WIKI_SMOKE_PASSWORD, "smoke-secret");
    assert.equal(executed[0].env.WIKI_SMOKE_URL, "http://127.0.0.1:1234");
  } finally {
    restoreEnv(previousEnv);
  }
});

test("release readiness can include data consistency risk gate", async () => {
  const {
    parseArgs,
    buildReleaseReadinessSteps
  } = await import("../scripts/release-readiness-check.mjs");

  const options = parseArgs([
    "--skip-syntax",
    "--skip-lint",
    "--skip-unit",
    "--data-consistency-risk",
    "--data-consistency-risk-base-ref", "HEAD~1"
  ], {});
  const steps = buildReleaseReadinessSteps(options);

  assert.deepEqual(steps.map((step) => step.name), ["data-consistency-risk"]);
  assert.equal(steps[0].command, process.execPath);
  assert.ok(steps[0].args.includes("scripts/data-consistency-risk-gate.mjs"));
  assert.ok(steps[0].args.includes("--run-tests"));
  assert.ok(steps[0].args.includes("HEAD~1"));
});

test("release readiness fails smoke gate early without password", async () => {
  const { parseArgs, runReleaseReadiness } = await import("../scripts/release-readiness-check.mjs");
  const options = parseArgs([
    "--skip-syntax",
    "--skip-lint",
    "--skip-unit",
    "--smoke",
    "--smoke-env-file", path.join(os.tmpdir(), "missing-wiki-smoke-env")
  ], {});
  const executed = [];

  const result = await runReleaseReadiness({
    ...options,
    runCommand: async (step) => {
      executed.push(step.name);
      return { status: 0 };
    }
  });

  assert.equal(result.ok, false);
  assert.deepEqual(executed, []);
  assert.equal(result.steps[0].name, "smoke-config");
  assert.match(result.steps[0].error, /WIKI_SMOKE_PASSWORD/);
});

test("release readiness can explicitly allow smoke without password", async () => {
  const { parseArgs, runReleaseReadiness } = await import("../scripts/release-readiness-check.mjs");
  const options = parseArgs([
    "--skip-syntax",
    "--skip-lint",
    "--skip-unit",
    "--smoke",
    "--allow-smoke-without-password"
  ], {});
  const executed = [];

  const result = await runReleaseReadiness({
    ...options,
    runCommand: async (step) => {
      executed.push(step.name);
      return { status: 0 };
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(executed, ["smoke:p0"]);
});

test("release readiness stops at first failing step", async () => {
  const { runReleaseReadiness } = await import("../scripts/release-readiness-check.mjs");
  const executed = [];

  const result = await runReleaseReadiness({
    syntax: true,
    lint: true,
    unit: true,
    runCommand: async (step) => {
      executed.push(step.name);
      return { status: step.name === "lint" ? 1 : 0 };
    }
  });

  assert.equal(result.ok, false);
  assert.deepEqual(executed, ["syntax", "lint"]);
  assert.deepEqual(result.steps.map((step) => step.ok), [true, false]);
});

function restoreEnv(previousEnv = {}) {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
