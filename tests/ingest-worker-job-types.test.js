"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const jobs = require("../core/contracts/ingest-worker-job-types.js");
const { createProductionRuntimeUnitCatalog } = require("../core/production-runtime-units.js");
const {
  BACKGROUND_ONLY_JOB_TYPES,
  CONTENT_OPTIONAL_JOB_TYPES,
  DEFAULT_IDLE_JOB_MAX_WAIT_MS_BY_TYPE,
  DEFAULT_JOB_EXECUTION_TIMEOUT_MS_BY_TYPE,
  DEFAULT_JOB_TYPE_WEIGHTS,
  DEFAULT_JOB_TYPES,
  IDLE_ONLY_JOB_TYPES,
  SPLIT_RUNTIME_MIGRATION_JOB_TYPES,
  resolveWorkerJobPriority
} = require("../ingest/ingest-worker-job-scheduling-config.js");
const { isSupportedJob, runWorkerJob } = require("../ingest/ingest-worker-job-runtime.js");

test("all non-optional content and maintenance jobs have exactly one worker dispatch key", () => {
  const catalog = createProductionRuntimeUnitCatalog();
  const optional = Object.values(CONTENT_OPTIONAL_JOB_TYPES).flat();
  const types = ["content-worker", "knowledge-maintenance-worker"]
    .flatMap(name => catalog.get(name).jobTypes)
    .filter(type => !optional.includes(type));
  assert.deepEqual(Object.values(jobs).sort(), types.sort());
  assert.deepEqual([
    ...DEFAULT_JOB_TYPES, ...SPLIT_RUNTIME_MIGRATION_JOB_TYPES, jobs.ENTRY_PUBLICATION_EFFECTS_JOB_TYPE
  ].sort(), types);
  for (const type of types) {
    assert.equal(isSupportedJob({ type, payload: {} }), true, type);
    assert.equal(isSupportedJob({ type }), false, type);
  }
  for (const type of [...optional, "unknown", "constructor", "__proto__"]) {
    const job = { type, payload: {} };
    assert.equal(isSupportedJob(job), false);
    assert.throws(() => runWorkerJob({ job }), /Unsupported worker job/);
  }
});

test("legacy lease order and fixed priorities survive split worker migration", () => {
  assert.deepEqual(DEFAULT_JOB_TYPES, [
    "ingest-materials", "person-ceo-enrichment", "person-enrichment", "company-ceo-recovery",
    "material-vector-index", "entry-search-index", "source-vector-cleanup", "wiki-lint",
    "wiki-lint-fact-audit", "wiki-lint-remediation", "industry-research-draft-reaudit",
    "company-directory-classification", "company-profile-remediation", "knowledge-gap-research",
    "web-corpus-frontier"
  ]);
  assert.deepEqual(DEFAULT_JOB_TYPES.slice(1).map(type => resolveWorkerJobPriority({ type })),
    [50, 50, 55, 80, 85, 75, 90, 90, 90, 70, 65, 70, 96, 98]);
  assert.equal(resolveWorkerJobPriority({ type: "entry-publication-effects" }), -200);
  assert.equal(resolveWorkerJobPriority({
    type: "industry-research-draft-reaudit", payload: { entryType: "行业" }
  }), 0);
  assert.deepEqual(DEFAULT_JOB_TYPE_WEIGHTS, { "entry-publication-effects": 5 });
});

test("idle aging, exclusive background work and execution timeouts are independent", () => {
  assert.deepEqual([...IDLE_ONLY_JOB_TYPES].sort(), DEFAULT_JOB_TYPES.slice(4).sort());
  assert.deepEqual(BACKGROUND_ONLY_JOB_TYPES, ["web-corpus-frontier"]);
  assert.deepEqual(DEFAULT_JOB_EXECUTION_TIMEOUT_MS_BY_TYPE, { "web-corpus-frontier": 120000 });
  assert.deepEqual(DEFAULT_JOB_TYPES.slice(3).map(type => DEFAULT_IDLE_JOB_MAX_WAIT_MS_BY_TYPE[type] / 60000),
    [2, 10, 10, 2, 5, 5, 5, 2, 2, 2, 5, 10]);
});
