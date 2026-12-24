#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createUsCompanyInvestmentFieldBackfillService } = require("../us-company/investment-field-backfill-service.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({
      rootDir: path.resolve(__dirname, ".."),
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.resolve(__dirname, "../.env"));
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    await store.ensureSchema();
    const result = await createUsCompanyInvestmentFieldBackfillService({ store }).run(options);
    if (!result.ok) throw new Error(result.error || "US investment field backfill failed");
    writeStdout(JSON.stringify(result, null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
}

function parseArgs(argv = []) {
  const options = { execute: false, limit: 0, expectedCommit: "" };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--execute") options.execute = true;
    else if (argv[index] === "--dry-run") options.execute = false;
    else if (argv[index] === "--limit") options.limit = Math.max(0, Number.parseInt(argv[++index], 10) || 0);
    else if (argv[index] === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
  }
  return options;
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs };
