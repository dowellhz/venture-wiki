"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getTaskArtifactConfig, getTaskArtifactRetentionConfig, TASK_ARTIFACT_DEFAULTS, TASK_ARTIFACT_MAXIMUMS } = require("../shared/runtime-config.js");

test("artifact runtime defaults and explicit env remain bounded and independent", () => {
  assert.deepEqual(getTaskArtifactConfig({}), TASK_ARTIFACT_DEFAULTS);
  assert.deepEqual(getTaskArtifactConfig({ TASK_ARTIFACT_MAX_BYTES: "1024", TASK_ARTIFACT_TASK_MAX_BYTES: "4096", TASK_ARTIFACT_TASK_MAX_COUNT: "2" }),
    { maxArtifactBytes: 1024, maxTaskBytes: 4096, maxArtifacts: 2 });
  assert.notEqual(getTaskArtifactConfig({}), TASK_ARTIFACT_DEFAULTS);
});
test("invalid capacity env is rejected instead of silently granting default capacity", () => {
  for (const raw of ["0", "-1", "1.5", "NaN", "Infinity", String(TASK_ARTIFACT_MAXIMUMS.maxArtifactBytes + 1)]) {
    assert.throws(() => getTaskArtifactConfig({ TASK_ARTIFACT_MAX_BYTES: raw }), TypeError);
  }
  assert.throws(() => getTaskArtifactConfig({ TASK_ARTIFACT_TASK_MAX_BYTES: "1024" }), /single artifact/);
  assert.throws(() => getTaskArtifactConfig({ TASK_ARTIFACT_TASK_MAX_COUNT: "4097" }), TypeError);
});

test("Wiki Store assembly forwards explicit artifact policy to the owned repository", () => {
  const { createPostgresWikiStore } = require("../storage/postgres/postgres-wiki-store.js");
  assert.throws(() => createPostgresWikiStore({ artifactLimits: { maxArtifactBytes: 100, maxTaskBytes: 10, maxArtifacts: 2 } }), /single artifact/);
  const store = createPostgresWikiStore({ artifactLimits: { maxArtifactBytes: 100, maxTaskBytes: 1000, maxArtifacts: 2 } });
  assert.equal(typeof store.writeRadarModelArtifact, "function");
  assert.equal(typeof store.findRadarModelArtifact, "function");
  assert.equal(typeof store.readTaskArtifactObservations, "function");
  assert.equal(typeof store.readTaskArtifactRetentionPreview, "function");
  assert.equal(typeof store.cleanupTaskArtifacts, "function");
  assert.equal(typeof store.readRadarExecutionReceiptRetentionPreview, "function");
  assert.equal(typeof store.cleanupRadarExecutionReceipts, "function");
});

test("retention configuration is bounded independently from original artifact capacity", () => {
  assert.deepEqual(getTaskArtifactRetentionConfig({}), { enabled: true, minimumAgeMs: 2592000000, limit: 10, maxBytes: 67108864 });
  assert.equal(getTaskArtifactRetentionConfig({ TASK_ARTIFACT_RETENTION_ENABLED: "false" }).enabled, false);
  for (const env of [{ TASK_ARTIFACT_RETENTION_ENABLED: "perhaps" }, { TASK_ARTIFACT_RETENTION_DAYS: "0" },
    { TASK_ARTIFACT_RETENTION_BATCH: "101" }, { TASK_ARTIFACT_RETENTION_MAX_BYTES: "1" }]) {
    assert.throws(() => getTaskArtifactRetentionConfig(env), TypeError);
  }
});
