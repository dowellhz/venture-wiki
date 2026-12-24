"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createBackupRetentionService } = require("../ops/backup-retention-service.js");
const { parseBackupTimestamp } = require("../ops/backup-artifact-catalog.js");

test("backup retention preview verifies candidates without deleting", async () => {
  const harness = createHarness();
  const result = await harness.service.run({ apply: false, policy: expiredPolicy() });

  assert.equal(result.ok, true);
  assert.equal(result.plan.deleteCandidates.length, 1);
  assert.equal(harness.removed.length, 0);
  assert.deepEqual(harness.events.map((event) => event.type), ["ops.backup_retention.preview"]);
});

test("backup retention interprets deployment filenames in the configured server timezone", async () => {
  const entries = restorePointArtifacts("20260801-111454");
  const harness = createHarness({
    entries,
    now: Date.UTC(2026, 7, 1, 3, 20)
  });
  const result = await harness.service.run({
    apply: false,
    policy: { ...expiredPolicy(), timestampUtcOffsetMinutes: 480 }
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan.policy.timestampUtcOffsetMinutes, 480);
  assert.equal(result.plan.kept[0].timestampMs, Date.UTC(2026, 7, 1, 3, 14, 54));
  assert.doesNotMatch(result.plan.kept[0].reasons.join(","), /future_timestamp/);
});

test("backup retention apply deletes verified groups", async () => {
  const harness = createHarness();
  const result = await harness.service.run({ apply: true, policy: expiredPolicy() });

  assert.equal(result.ok, true);
  assert.equal(result.deletedGroups, 1);
  assert.deepEqual(harness.removed, ["postgres:20260101-120000"]);
});

test("backup retention fails closed when restore verification fails", async () => {
  const harness = createHarness({
    verify: (point) => point.timestamp === "20260101-120000"
      ? { ok: false, error: "bad checksum" }
      : { ok: true }
  });
  const result = await harness.service.run({ apply: true, policy: expiredPolicy() });

  assert.equal(result.ok, true);
  assert.equal(result.deletedGroups, 0);
  assert.equal(result.plan.blocked[0].validationError, "bad checksum");
  assert.equal(harness.removed.length, 0);
});

test("backup retention rejects an over-limit plan before deleting", async () => {
  const harness = createHarness();
  const result = await harness.service.run({
    apply: true,
    policy: expiredPolicy(),
    limits: { maxDeleteGroups: 0, maxDeleteBytes: 1000 }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /exceed limit/);
  assert.equal(harness.removed.length, 0);
});

test("backup retention skips safely while the shared operation lock is busy", async () => {
  const harness = createHarness({ acquired: false });
  const result = await harness.service.run({ apply: true, policy: expiredPolicy() });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.equal(result.reason, "operation_lock_busy");
});

test("backup retention blocks all deletion when a protected latest restore point is invalid", async () => {
  const entries = [
    artifact("postgres-20260730-120000.dump", 90),
    artifact("postgres-20260730-120000.dump.sha256", 10),
    artifact("postgres-20260101-120000.dump", 90),
    artifact("postgres-20260101-120000.dump.sha256", 10)
  ];
  const harness = createHarness({
    entries,
    verify: (point) => point.timestamp === "20260730-120000"
      ? { ok: false, error: "latest corrupt" }
      : { ok: true }
  });
  const result = await harness.service.run({
    apply: true,
    policy: { ...expiredPolicy(), keepLatestRestorePoints: 1 }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "protected_restore_validation_failed");
  assert.equal(harness.removed.length, 0);
});

test("backup retention does not delete when the start audit is unavailable", async () => {
  const harness = createHarness({ auditError: new Error("audit unavailable") });
  const result = await harness.service.run({ apply: true, policy: expiredPolicy() });

  assert.equal(result.ok, false);
  assert.match(result.error, /audit unavailable/);
  assert.equal(harness.removed.length, 0);
});

function createHarness(options = {}) {
  const removed = [];
  const events = [];
  const entries = options.entries || [
    ...restorePointArtifacts("20260730-120000"),
    ...restorePointArtifacts("20260729-120000"),
    ...restorePointArtifacts("20260728-120000"),
    ...restorePointArtifacts("20260101-120000")
  ];
  const service = createBackupRetentionService({
    repository: {
      listDeployArtifacts: async () => entries,
      removeArtifactGroup: async (group) => removed.push(group.id)
    },
    verifier: { verifyRestorePoint: async (point) => options.verify?.(point) || options.verification || { ok: true } },
    lock: {
      tryAcquire: async () => options.acquired === false ? { acquired: false } : { acquired: true, token: "token" },
      release: async () => true
    },
    audit: { record: async (type, detail) => {
      if (options.auditError && type === "ops.backup_retention.started") throw options.auditError;
      events.push({ type, detail });
    } },
    withRetry: (fn) => fn(),
    now: () => options.now ?? parseBackupTimestamp("20260731-120000")
  });
  return { service, removed, events };
}

function expiredPolicy() {
  return {
    keepLatestRestorePoints: 3,
    dailyDays: 0,
    weeklyDays: 0,
    monthlyDays: 0,
    keepLatestFileSnapshots: 3,
    fileSnapshotMinAgeDays: 0
  };
}

function artifact(name, size) {
  return { name, path: `/srv/backups/deploy/${name}`, size, isFile: true, isSymbolicLink: false };
}

function restorePointArtifacts(timestamp) {
  return [
    artifact(`postgres-${timestamp}.dump`, 90),
    artifact(`postgres-${timestamp}.dump.sha256`, 10)
  ];
}
