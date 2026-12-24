#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { createPostgresAuditQueryDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createUsCompanyHistoricalQualityAuditService
} = require("../us-company/historical-quality-audit-service.js");

const ROOT_DIR = path.resolve(__dirname, "..");

async function main() {
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const store = createPostgresAuditQueryDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    const report = createUsCompanyHistoricalQualityAuditService().audit(
      await store.readUsCompanyRecords()
    );
    writeStdout(JSON.stringify({ ok: true, mode: "read-only", ...report }, null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = { main };
