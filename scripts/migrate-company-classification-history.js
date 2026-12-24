#!/usr/bin/env node
"use strict";
const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const {
  createPostgresClassificationHistoryMigrationDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { planClassificationHistory } = require("../company/company-directory-classification-history-plan.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");

function parseArgs(argv = []) {
  const options = { execute: false };
  const flags = { "--entry-id": "entryId", "--source-signature": "sourceSignature", "--fingerprint": "fingerprint", "--expected-commit": "expectedCommit" };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--execute") options.execute = true;
    else if (flag === "--dry-run") options.execute = false;
    else if (flags[flag] && argv[i + 1] && !argv[i + 1].startsWith("--")) options[flags[flag]] = argv[++i];
    else throw new Error(`Unknown or incomplete argument: ${flag}`);
  }
  if (!options.entryId || !options.sourceSignature) throw new Error("--entry-id and --source-signature are required");
  if (options.execute && (!options.fingerprint || !options.expectedCommit)) throw new Error("Execution requires --fingerprint and --expected-commit");
  return options;
}
async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({ rootDir: path.resolve(__dirname, ".."), expectedCommit: options.expectedCommit });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.resolve(__dirname, "../.env"));
  const store = createPostgresClassificationHistoryMigrationDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    const input = { entryId: options.entryId, sourceSignature: options.sourceSignature };
    const result = options.execute
      ? await store.migrateClassificationHistory(input, { planMigration: planClassificationHistory, expectedFingerprint: options.fingerprint })
      : await store.inspectClassificationHistory(input, { planMigration: planClassificationHistory });
    writeStdout(JSON.stringify({ mode: options.execute ? "migrate" : "preview", ...result }, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally { await store.close(); }
}
if (require.main === module) main().catch(error => { writeStderr(error.stack || String(error)); process.exitCode = 1; });
module.exports = { parseArgs };
