#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { writeStderr, writeStdout } = require("../shared/cli-output.js");
const { createPostgresAuditRuntimeStorage } = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createPostgresContentRelationMigrationAudit
} = require("../storage/postgres/content-relation/postgres-content-relation-migration-audit.js");
const {
  createRelationMigrationAuditService
} = require("../content-relation/relation-migration-audit-service.js");
const {
  AUTHORITATIVE_PROJECTION_VERSION
} = require("../content-relation/relation-projection-service.js");

function parseArgs(argv = []) {
  const options = {
    assertReady: false,
    minimumReportCoverage: 0.95,
    minimumEvidenceCoverage: 0.95,
    minimumEntryProjectionCoverage: 0.95,
    minimumUsFundingModelCoverage: 0.95
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--assert-ready") options.assertReady = true;
    if (arg === "--minimum-report-coverage") {
      options.minimumReportCoverage = rate(argv[index += 1], 0.95);
    }
    if (arg === "--minimum-evidence-coverage") {
      options.minimumEvidenceCoverage = rate(argv[index += 1], 0.95);
    }
    if (arg === "--minimum-entry-projection-coverage") {
      options.minimumEntryProjectionCoverage = rate(argv[index += 1], 0.95);
    }
    if (arg === "--minimum-us-funding-model-coverage") {
      options.minimumUsFundingModelCoverage = rate(argv[index += 1], 0.95);
    }
  }
  return options;
}

async function runAudit({ service, options, output = writeStdout } = {}) {
  const report = await service.inspect(options);
  output(JSON.stringify(report, null, 2));
  if (options.assertReady && !report.readyToStopLegacyWrites) {
    return { ...report, ok: false, error: "Content relation migration gates are not ready" };
  }
  return report;
}

async function main() {
  const rootDir = path.resolve(__dirname, "..");
  await loadEnvFile(path.join(rootDir, ".env"));
  const { dataAccess: store } = createPostgresAuditRuntimeStorage({});
  try {
    if (!store.isEnabled()) {
      writeStderr("Postgres is disabled: DATABASE_URL is not configured.");
      process.exitCode = 1;
      return;
    }
    const repository = createPostgresContentRelationMigrationAudit({
      postgresWikiStore: store,
      projectionVersion: AUTHORITATIVE_PROJECTION_VERSION
    });
    const service = createRelationMigrationAuditService({ repository });
    const result = await runAudit({
      service,
      options: parseArgs(process.argv.slice(2))
    });
    if (result.ok === false) {
      writeStderr(result.error);
      process.exitCode = 1;
    }
  } finally {
    await store.close?.().catch(() => {});
  }
}

function rate(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : fallback;
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  runAudit
};
