#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { Result } = require("../shared/result.js");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const {
  createPostgresFinancingRadarLegacyMigrationDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

function parseArgs(argv = []) {
  const options = { execute: false, expectedCommit: "", expectedFingerprint: "", includeRecords: false, help: false };
  const seen = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (seen.has(arg)) throw new Error(`Duplicate option: ${arg}`);
    seen.add(arg);
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--include-records") options.includeRecords = true;
    else if (arg === "--help") options.help = true;
    else if (arg === "--expected-commit" || arg === "--expected-fingerprint") {
      const value = String(argv[++index] || "");
      const length = arg === "--expected-commit" ? 40 : 64;
      if (!new RegExp(`^[a-f0-9]{${length}}$`).test(value)) throw new Error(`${arg} requires ${length} lowercase hex characters`);
      options[arg === "--expected-commit" ? "expectedCommit" : "expectedFingerprint"] = value;
    } else throw new Error(`Unknown option: ${arg}`);
  }
  if (seen.has("--execute") && seen.has("--dry-run")) throw new Error("Choose either --execute or --dry-run");
  if (options.execute && (!options.expectedCommit || !options.expectedFingerprint)) {
    throw new Error("--execute requires --expected-commit and --expected-fingerprint from inspection");
  }
  return options;
}

async function runMigration({ store, options, rootDir, verifyWriteTarget = verifyDeploymentWriteTarget }) {
  if (options.execute) {
    if (!/^[a-f0-9]{64}$/.test(options.expectedFingerprint || "")) {
      return Result.fail("迁移必须指定检查得到的快照指纹", { code: "RADAR_LEGACY_FINGERPRINT_REQUIRED" });
    }
    const guard = verifyWriteTarget({ rootDir, expectedCommit: options.expectedCommit });
    if (!guard.ok) return guard;
  }
  if (!store.isEnabled()) return Result.fail("Postgres is disabled: DATABASE_URL is not configured.");
  if (options.execute) {
    const result = await store.migrateFinancingRadarLegacyState({ expectedFingerprint: options.expectedFingerprint });
    if (!result.ok) return result;
    return Result.ok({ dryRun: false, replayed: result.replayed, migration: result.manifest });
  }
  const report = await store.inspectFinancingRadarLegacyState();
  const { collections, ...inspection } = report.inspection;
  return Result.ok({
    dryRun: true,
    inspection,
    uniqueCandidates: collections.candidates.length,
    uniqueRuns: collections.runs.length,
    migration: report.migration,
    migrationStatus: report.migrationStatus,
    ...(options.includeRecords ? { snapshot: report.snapshot, collections } : {})
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    writeStdout("Usage: node scripts/migrate-financing-radar-legacy.js [--dry-run] [--include-records]\n"
      + "       node scripts/migrate-financing-radar-legacy.js --execute --expected-commit <40 hex> --expected-fingerprint <64 hex>\n"
      + "Inspection is read-only. Execute imports once in a transaction; stop radar writes during this maintenance operation.");
    return;
  }
  const rootDir = path.resolve(__dirname, "..");
  await loadEnvFile(path.join(rootDir, ".env"));
  const store = createPostgresFinancingRadarLegacyMigrationDataAccess({});
  try {
    const result = await runMigration({ store, options, rootDir });
    writeStdout(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally {
    await store.close();
  }
}

if (require.main === module) main().catch(error => { writeStderr(error); process.exitCode = 1; });
module.exports = { parseArgs, runMigration };
