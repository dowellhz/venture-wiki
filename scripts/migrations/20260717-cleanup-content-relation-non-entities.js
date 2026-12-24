#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { loadEnvFile } = require("../../shared/runtime-config.js");
const { writeStderr, writeStdout } = require("../../shared/cli-output.js");
const {
  createPostgresContentRelationCleanupRuntimeStorage
} = require("../../storage/data-access/postgres-runtime-data-access.js");
const {
  verifyContentRelationWriteTarget
} = require("../content-relation-operation-guard.js");

function parseArgs(argv = []) {
  const options = { execute: false, expectedCommit: "" };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--execute") options.execute = true;
    if (argv[index] === "--expected-commit") {
      options.expectedCommit = String(argv[index += 1] || "").trim();
    }
  }
  return options;
}

async function runCleanup({ repository, options } = {}) {
  if (!options.execute) {
    const preview = await repository.inspectDisallowedEntities();
    return { ...preview, dryRun: true };
  }
  const result = await repository.removeDisallowedEntities();
  return { ...result, dryRun: false };
}

async function main() {
  const rootDir = path.resolve(__dirname, "..", "..");
  await loadEnvFile(path.join(rootDir, ".env"));
  const options = parseArgs(process.argv.slice(2));
  if (options.execute) {
    const guard = verifyContentRelationWriteTarget({
      rootDir,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) {
      writeStderr(guard.error);
      process.exitCode = 1;
      return;
    }
  }
  const runtimeStorage = createPostgresContentRelationCleanupRuntimeStorage({});
  const store = runtimeStorage.dataAccess;
  try {
    if (!store.isEnabled()) {
      writeStderr("Postgres is disabled: DATABASE_URL is not configured.");
      process.exitCode = 1;
      return;
    }
    const result = await runCleanup({
      repository: runtimeStorage.cleanupRepository,
      options
    });
    writeStdout(JSON.stringify(result, null, 2));
    if (result.ok === false) process.exitCode = 1;
  } finally {
    await store.close?.().catch(() => {});
  }
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, runCleanup };
