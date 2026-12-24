#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");

const ROOT_DIR = path.resolve(__dirname, "..");

async function main() {
  const execute = process.argv.slice(2).includes("--execute");
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    const result = await runReconcile({ store, execute });
    writeStdout(JSON.stringify({ mode: execute ? "execute" : "dry-run", ...result }, null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
}

async function runReconcile({ store, execute = false }) {
  await store.ensureSchema();
  return store.reconcileUsCompanyInvestorRegistry({ execute });
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = { main, runReconcile };
