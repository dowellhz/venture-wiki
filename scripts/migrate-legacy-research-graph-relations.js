#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { writeStderr, writeStdout } = require("../shared/cli-output.js");
const {
  createPostgresLegacyResearchGraphMigrationRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createLegacyResearchGraphMigrationService
} = require("../content-relation/legacy-research-graph-migration-service.js");
const { verifyContentRelationWriteTarget } = require("./content-relation-operation-guard.js");

function parseArgs(argv = []) {
  const options = { execute: false, limit: 100, offset: 0, expectedCommit: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    if (arg === "--limit") options.limit = positiveInteger(argv[index += 1], 100);
    if (arg === "--offset") options.offset = nonNegativeInteger(argv[index += 1], 0);
    if (arg === "--expected-commit") options.expectedCommit = String(argv[index += 1] || "").trim();
  }
  return options;
}

async function runMigration({ service, options, output = writeStdout } = {}) {
  const entryIds = await service.listTargets(options);
  const reports = [];
  for (const entryId of entryIds) {
    const result = options.execute
      ? await service.migrateReport(entryId)
      : await service.previewReport(entryId);
    if (result?.ok === false) return result;
    reports.push(result);
  }
  const summary = {
    ok: true,
    dryRun: !options.execute,
    reports: reports.length,
    assertions: reports.reduce((total, item) => total + Number(item.assertions || 0), 0),
    evidence: reports.reduce((total, item) => total + Number(item.evidence || 0), 0),
    entries: reports.map((item) => ({
      entryId: item.entryId,
      title: item.title,
      assertions: item.assertions
    }))
  };
  output(JSON.stringify(summary, null, 2));
  return summary;
}

async function main() {
  const rootDir = path.resolve(__dirname, "..");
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
  const runtimeStorage = createPostgresLegacyResearchGraphMigrationRuntimeStorage({});
  const store = runtimeStorage.dataAccess;
  try {
    if (!store.isEnabled()) {
      writeStderr("Postgres is disabled: DATABASE_URL is not configured.");
      process.exitCode = 1;
      return;
    }
    const service = createLegacyResearchGraphMigrationService({
      migrationRepository: runtimeStorage.migrationRepository,
      relationRepository: runtimeStorage.relationRepository
    });
    const result = await runMigration({ service, options });
    if (result?.ok === false) {
      writeStderr(result.error || "Legacy research graph migration failed.");
      process.exitCode = 1;
    }
  } finally {
    await store.close?.().catch(() => {});
  }
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  runMigration
};
