"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("backup retention CLI defaults to a non-destructive preview", async () => {
  const { runBackupRetention } = await import("../scripts/backup-retention.mjs");
  let envLoads = 0;
  let removals = 0;
  const result = await runBackupRetention({
    projectDir: "/srv/wiki",
    loadEnvFile: async () => { envLoads += 1; },
    config: {
      backup: {
        mode: "apply",
        keepLatestRestorePoints: 3,
        dailyDays: 7,
        weeklyDays: 28,
        monthlyDays: 90,
        keepLatestFileSnapshots: 3,
        fileSnapshotMinAgeDays: 14,
        maxDeleteGroups: 20,
        maxDeleteBytes: 1000
      }
    },
    repository: {
      listDeployArtifacts: async () => [],
      removeArtifactGroup: async () => { removals += 1; }
    },
    verifier: { verifyRestorePoint: async () => ({ ok: true }) },
    lock: { tryAcquire: async () => ({ acquired: true, token: "token" }), release: async () => true },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    audit: { record: async () => {} },
    now: () => Date.UTC(2026, 6, 31)
  });

  assert.equal(result.ok, true);
  assert.equal(result.apply, false);
  assert.equal(envLoads, 1);
  assert.equal(removals, 0);
});

test("backup retention CLI off mode does not construct or touch storage", async () => {
  const { runBackupRetention } = await import("../scripts/backup-retention.mjs");
  const result = await runBackupRetention({
    projectDir: "/srv/wiki",
    loadEnvFile: async () => {},
    config: { backup: { mode: "off" } },
    useConfiguredMode: true
  });

  assert.deepEqual(result, { ok: true, skipped: true, reason: "backup_retention_off" });
});

test("backup retention CLI only applies configured mode when explicitly requested", async () => {
  const { runBackupRetention } = await import("../scripts/backup-retention.mjs");
  let removals = 0;
  const config = {
    backup: {
      mode: "apply",
      keepLatestRestorePoints: 3,
      dailyDays: 7,
      weeklyDays: 28,
      monthlyDays: 90,
      keepLatestFileSnapshots: 3,
      fileSnapshotMinAgeDays: 14,
      maxDeleteGroups: 20,
      maxDeleteBytes: 1000
    }
  };
  const result = await runBackupRetention({
    projectDir: "/srv/wiki",
    loadEnvFile: async () => {},
    config,
    useConfiguredMode: true,
    repository: {
      listDeployArtifacts: async () => [],
      removeArtifactGroup: async () => { removals += 1; }
    },
    verifier: { verifyRestorePoint: async () => ({ ok: true }) },
    lock: { tryAcquire: async () => ({ acquired: true, token: "token" }), release: async () => true },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    audit: { record: async () => {} }
  });

  assert.equal(result.ok, true);
  assert.equal(result.apply, true);
  assert.equal(removals, 0);
});

test("backup retention CLI can borrow an already verified deployment lock", async () => {
  const { runBackupRetention } = await import("../scripts/backup-retention.mjs");
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), "wiki-retention-lock-"));
  const lockDir = path.join(projectDir, "data", "deploy-operation.lock");
  try {
    await fs.mkdir(lockDir, { recursive: true });
    await fs.writeFile(path.join(lockDir, "token"), "deployment-token\n", "utf8");
    await fs.writeFile(path.join(lockDir, "metadata"), "{}\n", "utf8");
    const result = await runBackupRetention({
      projectDir,
      operationLockToken: "deployment-token",
      loadEnvFile: async () => {},
      config: { backup: { mode: "apply" } },
      repository: { listDeployArtifacts: async () => [], removeArtifactGroup: async () => {} },
      verifier: { verifyRestorePoint: async () => ({ ok: true }) },
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      audit: { record: async () => {} }
    });
    assert.equal(result.ok, true);
    assert.equal(await fs.readFile(path.join(lockDir, "token"), "utf8"), "deployment-token\n");
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
});
