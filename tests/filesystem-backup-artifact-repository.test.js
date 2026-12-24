"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createFilesystemBackupArtifactRepository } = require("../ops/filesystem-backup-artifact-repository.js");

test("filesystem backup repository exposes metadata without following symlinks", async () => {
  const repository = createFilesystemBackupArtifactRepository({
    deployDir: "/srv/wiki/backups/deploy",
    fsApi: {
      readdir: async () => [{ name: "postgres-20260731-120000.dump", isFile: () => true }],
      lstat: async () => ({ size: 42, mtimeMs: 10, isFile: () => true, isSymbolicLink: () => false })
    }
  });

  assert.deepEqual(await repository.listDeployArtifacts(), [{
    name: "postgres-20260731-120000.dump",
    path: "/srv/wiki/backups/deploy/postgres-20260731-120000.dump",
    size: 42,
    mtimeMs: 10,
    isFile: true,
    isSymbolicLink: false
  }]);
});

test("filesystem backup repository refuses path escape before deletion", async () => {
  const repository = createFilesystemBackupArtifactRepository({
    deployDir: "/srv/wiki/backups/deploy",
    fsApi: {}
  });

  await assert.rejects(
    repository.removeArtifactGroup({ files: [{ name: "outside", path: "/srv/wiki/backups/outside.dump" }] }),
    /escapes deploy directory/
  );
});

test("filesystem backup repository rolls staged files back when a group move fails", async () => {
  const renames = [];
  const repository = createFilesystemBackupArtifactRepository({
    deployDir: "/srv/wiki/backups/deploy",
    fsApi: {
      lstat: async () => ({ isFile: () => true, isSymbolicLink: () => false }),
      mkdtemp: async () => "/srv/wiki/backups/deploy/.retention-trash-test",
      rename: async (source, target) => {
        renames.push([source, target]);
        if (source.endsWith("second.dump")) throw new Error("move failed");
      },
      rm: async () => {}
    }
  });

  await assert.rejects(repository.removeArtifactGroup({ files: [
    { name: "first.dump", path: "/srv/wiki/backups/deploy/first.dump" },
    { name: "second.dump", path: "/srv/wiki/backups/deploy/second.dump" }
  ] }), /move failed/);
  assert.deepEqual(renames.at(-1), [
    "/srv/wiki/backups/deploy/.retention-trash-test/first.dump",
    "/srv/wiki/backups/deploy/first.dump"
  ]);
});
