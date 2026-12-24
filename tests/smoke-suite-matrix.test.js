"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("smoke suite matrix selects implemented P0 release gates", async () => {
  const { selectSmokeSuites } = await import("../scripts/smoke-suite-matrix.mjs");

  const suites = selectSmokeSuites({ tier: "p0" });

  assert.ok(suites.length >= 8);
  assert.equal(suites.every((suite) => suite.tier === "p0"), true);
  assert.equal(suites.every((suite) => Array.isArray(suite.command)), true);
  assert.ok(suites.some((suite) => suite.id === "company-financial-tables"));
  assert.ok(suites.some((suite) => suite.id === "company-directory-detail-journey"));
  assert.ok(suites.some((suite) => suite.id === "global-search-company-journey"));
  assert.ok(suites.some((suite) => suite.id === "legal-document-layout"));
  assert.ok(suites.some((suite) => suite.id === "legal-document-preview"));
});

test("smoke suite matrix keeps P1/P2 suites executable", async () => {
  const { buildSmokeMatrixReport } = await import("../scripts/smoke-suite-matrix.mjs");

  const report = buildSmokeMatrixReport({ tier: "all" });

  assert.equal(report.ok, true);
  assert.ok(report.byTier.p1.implemented > 0);
  assert.equal(report.byTier.p1.planned, 0);
  assert.ok(report.byTier.p2.implemented >= 3);
  assert.equal(report.byTier.p2.planned, 0);
  assert.ok(report.suites.some((suite) => suite.id === "entry-pdf-download-journey" && suite.status === "implemented"));
  assert.ok(report.suites.some((suite) => suite.id === "entry-edit-version-journey" && suite.status === "implemented"));
  assert.ok(report.suites.some((suite) => suite.id === "qa-entry-question-journey" && suite.status === "implemented"));
  assert.ok(report.suites.some((suite) => suite.id === "wiki-lint-remediation-journey" && suite.status === "implemented"));
  assert.ok(report.suites.some((suite) => suite.id === "ingest-draft-publish-flow" && suite.status === "implemented"));
  assert.ok(report.suites.some((suite) => suite.id === "financing-radar-worker-flow" && suite.status === "implemented"));
  assert.ok(report.suites.some((suite) => suite.id === "weekly-financing-digest-flow" && suite.status === "implemented"));
  assert.ok(report.suites.some((suite) => suite.id === "feishu-webhook-question-flow" && suite.status === "implemented"));
});

test("smoke suite runner executes implemented commands in matrix order", async () => {
  const { runSmokeMatrix } = await import("../scripts/smoke-suite-matrix.mjs");
  const executed = [];

  const report = runSmokeMatrix({ tier: "p0", run: true, strict: true }, {
    runCommand(suite) {
      executed.push(suite.id);
      return { status: 0 };
    }
  });

  assert.equal(report.ok, true);
  assert.deepEqual(executed, report.suites.map((suite) => suite.id));
  assert.equal(report.results.every((result) => result.status === "passed"), true);
});

test("smoke suite runner strict mode runs implemented P1 suites", async () => {
  const { runSmokeMatrix } = await import("../scripts/smoke-suite-matrix.mjs");
  const executed = [];

  const report = runSmokeMatrix({ tier: "p1", run: true, strict: true }, {
    runCommand(suite) {
      executed.push(suite.id);
      return { status: 0 };
    }
  });

  assert.equal(report.ok, true);
  assert.equal(executed.length, report.suites.length);
  assert.equal(report.results.every((result) => result.status === "passed"), true);
});

test("smoke suite runner executes implemented P2 suites outside strict mode", async () => {
  const { runSmokeMatrix } = await import("../scripts/smoke-suite-matrix.mjs");

  const report = runSmokeMatrix({ tier: "p2", run: true }, {
    runCommand() {
      return { status: 0 };
    }
  });

  assert.equal(report.ok, true);
  assert.ok(report.results.length > 0);
  assert.ok(report.results.some((result) => result.status === "passed" && result.ok === true));
  assert.equal(report.results.some((result) => result.status === "planned"), false);
});

test("smoke suite runner can execute implemented P1 suites without planned suites", async () => {
  const { runSmokeMatrix } = await import("../scripts/smoke-suite-matrix.mjs");
  const executed = [];

  const report = runSmokeMatrix({ tier: "p1", run: true, implementedOnly: true, strict: true }, {
    runCommand(suite) {
      executed.push(suite.id);
      return { status: 0 };
    }
  });

  assert.equal(report.ok, true);
  assert.deepEqual(executed, [
    "entry-edit-version-journey",
    "qa-entry-question-journey",
    "wiki-lint-remediation-journey",
    "entry-pdf-download-journey",
    "research-figure-render-journey"
  ]);
  assert.equal(report.results[0].status, "passed");
});

test("smoke suite runner can execute implemented P2 suites without planned suites", async () => {
  const { runSmokeMatrix } = await import("../scripts/smoke-suite-matrix.mjs");
  const executed = [];

  const report = runSmokeMatrix({ tier: "p2", run: true, implementedOnly: true, strict: true }, {
    runCommand(suite) {
      executed.push(suite.id);
      return { status: 0 };
    }
  });

  assert.equal(report.ok, true);
  assert.deepEqual(executed, [
    "ingest-draft-publish-flow",
    "financing-radar-worker-flow",
    "weekly-financing-digest-flow",
    "feishu-webhook-question-flow"
  ]);
  assert.equal(report.results.every((result) => result.status === "passed"), true);
});

test("smoke suite matrix profiles separate release and nightly gates", async () => {
  const { readOptions, selectSmokeSuites } = await import("../scripts/smoke-suite-matrix.mjs");

  const release = readOptions(["--profile", "release", "--run"]);
  const nightly = readOptions(["--profile", "nightly", "--run"]);

  assert.equal(release.tier, "p0");
  assert.equal(release.strict, true);
  assert.equal(release.implementedOnly, false);
  assert.equal(nightly.tier, "all");
  assert.equal(nightly.strict, true);
  assert.equal(nightly.implementedOnly, true);
  assert.equal(nightly.mode, "e2e");
  assert.deepEqual(nightly.excludeIds, ["wiki-lint-remediation-journey"]);
  assert.equal(selectSmokeSuites(nightly).some((suite) => !suite.command), false);
  assert.equal(selectSmokeSuites(nightly).some((suite) => suite.mode === "focused"), false);
});

test("nightly selects real e2e commands instead of focused substitutes", async () => {
  const { readOptions, selectSmokeSuites } = await import("../scripts/smoke-suite-matrix.mjs");
  const suites = selectSmokeSuites(readOptions(["--profile", "nightly"]));

  assert.ok(suites.some((suite) => suite.id === "entry-pdf-download-journey" && suite.command.includes("smoke:entry-pdf-download")));
  assert.ok(suites.some((suite) => suite.id === "financing-radar-worker-flow" && suite.command.includes("smoke:financing-radar-flow")));
  assert.ok(suites.some((suite) => suite.id === "weekly-financing-digest-flow" && suite.command.includes("smoke:weekly-financing-digest-flow")));
  assert.ok(suites.some((suite) => suite.id === "entry-edit-version-journey" && suite.command.includes("smoke:entry-edit-version-e2e")));
  assert.ok(suites.some((suite) => suite.id === "qa-entry-question-journey" && suite.command.includes("smoke:qa-entry-question-e2e")));
  assert.equal(suites.some((suite) => suite.id === "wiki-lint-remediation-journey"), false);
  assert.ok(suites.some((suite) => suite.id === "feishu-webhook-question-flow" && suite.command.includes("smoke:feishu-webhook-question-e2e")));
});

test("ci isolated profile selects controllable P1 and complete P2 gates", async () => {
  const { readOptions, selectSmokeSuites } = await import("../scripts/smoke-suite-matrix.mjs");
  const suites = selectSmokeSuites(readOptions(["--profile", "ci-isolated"]));
  assert.deepEqual(suites.map((suite) => suite.id), [
    "entry-edit-version-journey",
    "qa-entry-question-journey",
    "wiki-lint-remediation-journey",
    "research-figure-render-journey",
    "ingest-draft-publish-flow",
    "financing-radar-worker-flow",
    "weekly-financing-digest-flow",
    "feishu-webhook-question-flow"
  ]);
  assert.equal(suites.every((suite) => suite.mode === "ci"), true);
  assert.ok(suites.find((suite) => suite.id === "qa-entry-question-journey").command.includes("qa-model-stub-journey"));
  assert.ok(suites.find((suite) => suite.id === "financing-radar-worker-flow").command.includes("--min-candidates"));
  assert.ok(suites.find((suite) => suite.id === "weekly-financing-digest-flow").command.includes("--min-events"));
});
