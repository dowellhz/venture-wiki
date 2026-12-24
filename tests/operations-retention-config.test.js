"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { GIB, getOperationsRetentionConfig } = require("../shared/runtime-config/operations-retention-config.js");

test("operations retention config is safe by default", () => {
  const config = getOperationsRetentionConfig({});

  assert.equal(config.backup.mode, "dry-run");
  assert.equal(config.journal.mode, "off");
  assert.equal(config.backup.keepLatestRestorePoints, 3);
  assert.equal(config.backup.timestampUtcOffsetMinutes, 480);
  assert.equal(config.disk.minFreeBytes, 5 * GIB);
});

test("operations retention config reads explicit env without mutating it", () => {
  const env = {
    BACKUP_RETENTION_MODE: "apply",
    BACKUP_RETENTION_KEEP_LATEST: "5",
    BACKUP_RETENTION_TIMESTAMP_UTC_OFFSET_MINUTES: "-300",
    WIKI_JOURNAL_RETENTION_MODE: "namespace",
    WIKI_JOURNAL_SERVICE_NAMES: "enterprise-wiki.service,worker.service",
    DEPLOY_DISK_BLOCK_PERCENT: "90"
  };
  const config = getOperationsRetentionConfig(env);

  assert.equal(config.backup.mode, "apply");
  assert.equal(config.backup.keepLatestRestorePoints, 5);
  assert.equal(config.backup.timestampUtcOffsetMinutes, -300);
  assert.equal(config.journal.mode, "namespace");
  assert.deepEqual(config.journal.serviceNames, ["enterprise-wiki.service", "worker.service"]);
  assert.equal(config.disk.blockPercent, 90);
  assert.equal(env.BACKUP_RETENTION_KEEP_LATEST, "5");
});

test("operations retention config never allows fewer than three protected restore points", () => {
  const config = getOperationsRetentionConfig({
    BACKUP_RETENTION_KEEP_LATEST: "1",
    BACKUP_RETENTION_FILE_KEEP_LATEST: "0"
  });

  assert.equal(config.backup.keepLatestRestorePoints, 3);
  assert.equal(config.backup.keepLatestFileSnapshots, 3);
});
