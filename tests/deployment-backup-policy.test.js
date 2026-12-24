"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("deployment backup policy skips ordinary code-only changes", async () => {
  const { decideDeploymentBackupPolicy } = await import("../scripts/deployment-backup-policy.mjs");
  const result = decideDeploymentBackupPolicy({
    baselineKnown: true,
    files: ["crawler/us-search-service.js", "tests/us-search-service.test.js"]
  });

  assert.equal(result.required, false);
  assert.equal(result.reason, "no data-sensitive changes");
});

test("deployment backup policy requires backups for schema and persistence changes", async () => {
  const { decideDeploymentBackupPolicy } = await import("../scripts/deployment-backup-policy.mjs");
  const result = decideDeploymentBackupPolicy({
    baselineKnown: true,
    files: ["sql/postgres-wiki-core.sql", "storage/postgres/wiki-entry-store.js"]
  });

  assert.equal(result.required, true);
  assert.deepEqual(result.matchedFiles, [
    "sql/postgres-wiki-core.sql",
    "storage/postgres/wiki-entry-store.js"
  ]);
});

test("deployment backup policy includes manifest data consistency risks", async () => {
  const { decideDeploymentBackupPolicy } = await import("../scripts/deployment-backup-policy.mjs");
  const result = decideDeploymentBackupPolicy({
    baselineKnown: true,
    files: ["entry/entry-source-manager.js"]
  });

  assert.equal(result.required, true);
  assert.deepEqual(result.matchedFiles, ["entry/entry-source-manager.js"]);
});

test("deployment backup policy fails safe when baseline is unavailable", async () => {
  const { decideDeploymentBackupPolicy } = await import("../scripts/deployment-backup-policy.mjs");
  const result = decideDeploymentBackupPolicy({
    baselineKnown: false,
    files: ["frontend/app.js"]
  });

  assert.equal(result.required, true);
  assert.equal(result.reason, "previous deployment commit is unavailable");
});

test("deployment backup policy supports an explicit always mode", async () => {
  const { decideDeploymentBackupPolicy } = await import("../scripts/deployment-backup-policy.mjs");
  const result = decideDeploymentBackupPolicy({
    baselineKnown: true,
    files: ["frontend/app.js"],
    mode: "always"
  });

  assert.equal(result.required, true);
  assert.equal(result.reason, "forced by backup mode");
});

test("deployment backup policy collects added changed and deleted files between deployments", async () => {
  const { collectChangedFiles } = await import("../scripts/deployment-backup-policy.mjs");
  const calls = [];
  const result = collectChangedFiles("old", "new", (args) => {
    calls.push(args);
    if (args[0] === "cat-file") return { status: 0, stdout: "" };
    return { status: 0, stdout: "crawler/search.js\nstorage/source/store.js\n" };
  });

  assert.equal(result.baselineKnown, true);
  assert.deepEqual(result.files, ["crawler/search.js", "storage/source/store.js"]);
  assert.deepEqual(calls.at(-1), [
    "diff",
    "--name-only",
    "--diff-filter=ACDMRTUXB",
    "old..new"
  ]);
});
