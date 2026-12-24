"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const { createRuntimeUnitCatalog, defineRuntimeUnit } = require("../core/runtime-unit.js");
const { createRuntimeUnitJobOwnership } = require("../core/runtime-unit-job-ownership.js");
const {
  PRODUCTION_RUNTIME_UNITS,
  createProductionRuntimeUnitCatalog,
  describeProductionRuntimeContracts
} = require("../core/production-runtime-units.js");
const { DEFAULT_JOB_TYPES } = require("../ingest/ingest-worker-job-scheduling-config.js");
const { SERVER_RESUMABLE_JOB_TYPES } = require("../server/server-lifecycle.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const EXPECTED_UNITS = [
  "content-worker",
  "knowledge-maintenance-worker",
  "radar-cn-worker",
  "radar-overseas-worker",
  "report-delivery-worker",
  "wiki-api"
];

test("production catalog declares the six target runtime units and real entrypoints", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  assert.deepEqual(catalog.describe().map((unit) => unit.name).sort(), EXPECTED_UNITS);
  for (const unit of catalog.describe()) {
    assert.equal(unit.lifecycle.health, true);
    assert.equal(unit.lifecycle.gracefulShutdown, true);
    assert.equal(unit.lifecycle.independentConcurrency, true);
    assert.equal(unit.contractVersion, "1");
    assert.equal(unit.capabilityVersion, "1");
    assert.ok(unit.requiredConfig.length > 0);
    assert.ok(unit.healthChecks.length > 0);
    assert.ok(unit.compatibilityExit.condition);
    for (const entrypoint of unit.entrypoints) {
      assert.equal(fs.existsSync(path.join(ROOT_DIR, entrypoint.path)), true, entrypoint.path);
    }
  }
});

test("target job and schedule ownership is exclusive and queryable", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  assert.equal(catalog.ownerOfJobType("ingest-materials"), "content-worker");
  assert.equal(catalog.ownerOfJobType("entry-search-index"), "knowledge-maintenance-worker");
  assert.equal(catalog.ownerOfJobType("weekly-financing-email-delivery"), "report-delivery-worker");
  assert.equal(catalog.ownerOfJobType("monthly-financing-email-delivery"), "report-delivery-worker");
  assert.equal(catalog.ownerOfJobType("weekly-financing-generate"), "report-delivery-worker");
  assert.equal(catalog.ownerOfJobType("weekly-financing-research"), "report-delivery-worker");
  assert.equal(catalog.ownerOfJobType("financing-report-scheduled-run"), "report-delivery-worker");
  assert.equal(catalog.ownerOfJobType("financing-radar-scan"), "radar-cn-worker");
  assert.equal(catalog.ownerOfScheduledTask("weekly-financing-report"), "report-delivery-worker");
  assert.equal(catalog.ownerOfScheduledTask("batch-ingest-drain"), "content-worker");
  assert.equal(catalog.ownerOfEntrypoint("server.mjs"), "wiki-api");
  assert.equal(catalog.ownerOfJobType("unknown"), null);
});

test("all jobs currently drained by the mixed ingest and API runtimes have a target owner", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  for (const jobType of [...DEFAULT_JOB_TYPES, ...SERVER_RESUMABLE_JOB_TYPES]) {
    assert.notEqual(catalog.ownerOfJobType(jobType), null, jobType);
  }
  assert.equal(catalog.ownerOfJobType("meeting-prep"), "content-worker");
  assert.equal(catalog.ownerOfJobType("wiki-lint-research"), "knowledge-maintenance-worker");
});

test("job ownership policy partitions mixed legacy claim lists for new composition roots", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  const content = createRuntimeUnitJobOwnership({ catalog, runtimeUnitName: "content-worker" });
  const maintenance = createRuntimeUnitJobOwnership({ catalog, runtimeUnitName: "knowledge-maintenance-worker" });
  assert.deepEqual(content.select(DEFAULT_JOB_TYPES), ["ingest-materials", "industry-research-draft-reaudit"]);
  assert.equal(maintenance.select(DEFAULT_JOB_TYPES).includes("entry-search-index"), true);
  assert.equal(content.partition(DEFAULT_JOB_TYPES).foreign.length > 0, true);
  assert.equal(content.assertOwns("meeting-prep"), true);
  assert.throws(() => content.assertOwns("wiki-lint"), /knowledge-maintenance-worker/);
  assert.throws(() => content.select(["new-unregistered-job"]), /unregistered/);
});

test("every worker launched by start.sh is assigned to one target runtime unit", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  const source = fs.readFileSync(path.join(ROOT_DIR, "start.sh"), "utf8");
  const launched = [...source.matchAll(/\bnode\s+(scripts\/[a-z0-9_./-]*worker\.mjs)\b/g)]
    .map((match) => match[1]);
  assert.equal(launched.length > 0, true);
  assert.deepEqual(launched.filter((entrypoint) => !catalog.ownerOfEntrypoint(entrypoint)), []);
});

test("catalog rejects duplicate runtime, entrypoint, job and schedule owners", () => {
  const base = PRODUCTION_RUNTIME_UNITS[1];
  assert.throws(() => createRuntimeUnitCatalog({ units: [base, base] }), /already owned|already/);
  assert.throws(() => createRuntimeUnitCatalog({ units: [
    base,
    { ...PRODUCTION_RUNTIME_UNITS[2], entrypoints: base.entrypoints }
  ] }), /entrypoint owner/);
  assert.throws(() => createRuntimeUnitCatalog({ units: [
    base,
    { ...PRODUCTION_RUNTIME_UNITS[2], jobTypes: [base.jobTypes[0]] }
  ] }), /job type owner/);
  assert.throws(() => createRuntimeUnitCatalog({ units: [
    PRODUCTION_RUNTIME_UNITS[2],
    { ...PRODUCTION_RUNTIME_UNITS[3], scheduledTasks: PRODUCTION_RUNTIME_UNITS[2].scheduledTasks }
  ] }), /scheduled task owner/);
});

test("runtime definitions require observable independently controlled lifecycle", () => {
  const valid = {
    name: "sample-worker",
    version: "1",
    kind: "worker",
    entrypoints: [{ path: "scripts/sample-worker.mjs", mode: "primary" }],
    resourceProfile: "background",
    requiredConfig: [{ name: "DATABASE_URL", secret: true }],
    conflictsWith: ["legacy-sample-owner"],
    healthChecks: [{ name: "postgres", owner: "platform-storage", capability: "postgres-readiness" }],
    compatibilityExit: {
      condition: "target owner stable",
      observationWindow: "one-release-window",
      rollbackOwner: "legacy-sample-owner"
    },
    contractVersion: "1",
    capabilityVersion: "1",
    lifecycle: { health: true, gracefulShutdown: true, independentConcurrency: true }
  };
  assert.equal(defineRuntimeUnit(valid).name, "sample-worker");
  assert.throws(() => defineRuntimeUnit({ ...valid, lifecycle: {} }), /lifecycle.health/);
  assert.throws(() => defineRuntimeUnit({ ...valid, kind: "api", jobTypes: ["sample-job"] }), /cannot own/);
});

test("runtime activation rejects missing config and conflicting compatibility owners", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  const blocked = catalog.validateActivation({
    activeUnits: ["content-worker"],
    activeOwners: ["legacy-content-job-owner"],
    configuredNames: ["DATABASE_URL"]
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.failures.join("\n"), /INTERNAL_API_TOKEN/);
  assert.match(blocked.failures.join("\n"), /legacy-content-job-owner/);

  const ready = catalog.validateActivation({
    activeUnits: ["content-worker"],
    configuredNames: ["DATABASE_URL", "INTERNAL_API_TOKEN"]
  });
  assert.deepEqual(ready, { ok: true, failures: [] });
});

test("runtime requirements expose names and secret metadata without config values", () => {
  const requirements = createProductionRuntimeUnitCatalog().requirementsFor("radar-overseas-worker");
  assert.equal(requirements.name, "radar-overseas-worker");
  assert.deepEqual(requirements.requiredConfig.map((item) => item.name), ["DATABASE_URL", "INTERNAL_API_TOKEN"]);
  assert.equal(JSON.stringify(requirements).includes("postgres://"), false);
  assert.equal(requirements.healthChecks.some((item) => item.capability === "bing-direct"), true);
});

test("deployment runtime contracts are generated from the production catalog", () => {
  const contracts = describeProductionRuntimeContracts();
  assert.deepEqual(Object.keys(contracts), EXPECTED_UNITS);
  assert.deepEqual(contracts["wiki-api"], { contractVersion: "1", capabilityVersion: "1" });
  assert.equal(Object.isFrozen(contracts), true);
});
