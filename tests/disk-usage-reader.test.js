"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createDiskUsageReader } = require("../ops/disk-usage-reader.js");

test("disk usage reader estimates the next backup from the largest existing dump", async () => {
  const reader = createDiskUsageReader({
    rootDir: "/",
    deployDir: "/srv/wiki/backups/deploy",
    fsApi: {
      statfs: async () => ({ blocks: 100, bavail: 30, bsize: 1024 }),
      readdir: async () => [
        { name: "postgres-20260730-120000.dump", isFile: () => true },
        { name: "notes.txt", isFile: () => true }
      ],
      lstat: async () => ({ size: 4096, isSymbolicLink: () => false })
    }
  });

  assert.deepEqual(await reader.read({ minBackupEstimateBytes: 2048 }), {
    totalBytes: 102400,
    availableBytes: 30720,
    expectedBackupBytes: 4096
  });
});

test("disk usage reader uses zero expected bytes when no backup is required", async () => {
  const reader = createDiskUsageReader({
    deployDir: "/srv/wiki/backups/deploy",
    fsApi: { statfs: async () => ({ blocks: 100, bavail: 30, bsize: 1024 }) }
  });
  const result = await reader.read({ backupRequired: false, minBackupEstimateBytes: 2048 });
  assert.equal(result.expectedBackupBytes, 0);
});

test("deployment reserves the live state copy and digest in addition to the database dump", async () => {
  const stateFile = "/srv/wiki/data/state.json";
  const reader = createDiskUsageReader({
    deployDir: "/srv/wiki/backups/deploy", stateFile,
    fsApi: {
      statfs: async () => ({ blocks: 100, bavail: 30, bsize: 1024 }),
      stat: async file => {
        assert.equal(file, stateFile);
        return { isFile: () => true, size: 3072 };
      },
      readdir: async () => ["postgres-20260730-120000.dump", "postgres-20260730-120000.dump.sha256",
        "state-20260730-120000.json"].map(name => ({ name, isFile: () => true })),
      lstat: async file => ({ size: file.endsWith(".sha256") ? 111 : 4096, isSymbolicLink: () => false })
    }
  });
  assert.equal((await reader.read()).expectedBackupBytes, 4096 + 3072 + 111);
  assert.equal((await reader.read({ minBackupEstimateBytes: 8192 })).expectedBackupBytes, 8192 + 3072 + 111);
  assert.equal((await reader.read({ backupRequired: false })).expectedBackupBytes, 0);
});

test("an absent state file is optional but inaccessible backup inputs fail preflight", async () => {
  let code = "ENOENT";
  const reader = createDiskUsageReader({
    deployDir: "/srv/wiki/backups/deploy", stateFile: "/srv/wiki/data/state.json",
    fsApi: {
      readdir: async () => [],
      stat: async () => { throw Object.assign(new Error(code), { code }); }
    }
  });
  assert.equal(await reader.estimateBackupBytes(4096), 4096);
  code = "EACCES";
  await assert.rejects(reader.estimateBackupBytes(), { code });
});
