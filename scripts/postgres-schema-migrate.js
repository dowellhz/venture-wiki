#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { createServerPaths } = require("../server/server-paths.js");
const { loadEnvFile, getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const {
  createPostgresSchemaMigrationService
} = require("../storage/postgres/migrations/postgres-schema-migration-service.js");

function parseArgs(argv = []) {
  const options = {
    apply: argv.includes("--apply"),
    verify: argv.includes("--verify")
  };
  if (options.apply && options.verify) {
    throw new TypeError("--apply and --verify cannot be used together");
  }
  return options;
}

async function runPostgresSchemaMigration({
  databaseUrl,
  apply = false,
  verify = false,
  requiredTables = [],
  rootDir = path.resolve(__dirname, ".."),
  PoolClass,
  migrationsLoader
} = {}) {
  if (!databaseUrl) throw new Error("DATABASE_URL is not configured");
  if (apply && verify) throw new TypeError("apply and verify cannot be used together");
  const Pool = PoolClass || require("pg").Pool;
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    return await createPostgresSchemaMigrationService({
      pool,
      rootDir,
      migrationsLoader
    }).run({ apply, requireCurrent: verify, requiredTables });
  } finally {
    await pool.end();
  }
}

async function main() {
  const rootDir = path.resolve(__dirname, "..");
  await loadEnvFile(createServerPaths(rootDir).envFile);
  const options = parseArgs(process.argv.slice(2));
  const result = await runPostgresSchemaMigration({
    databaseUrl: getRuntimeEnvValue("DATABASE_URL") || "",
    apply: options.apply,
    verify: options.verify,
    rootDir
  });
  writeStdout(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error.stack || error.message || error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, runPostgresSchemaMigration };
