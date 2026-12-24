#!/usr/bin/env node

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { Pool } = require("pg");
const { withRetry } = require("../shared/retry.js");
const { checkWorkerJobAcceptance } = require("./worker-job-acceptance-service.js");
const { getRuntimeEnvValue, loadEnvFile } = require("../shared/runtime-config.js");

await loadEnvFile("./.env");
const options = parseArgs(process.argv.slice(2));
const databaseUrl = getRuntimeEnvValue("DATABASE_URL");
if (!databaseUrl) {
  process.stdout.write("DATABASE_URL not set; worker job acceptance skipped\n");
  process.exit(0);
}
const pool = new Pool({ connectionString: databaseUrl });
try {
  const result = await waitForWorkerJobAcceptance({
    check: () => checkWorkerJobAcceptance({
      query: (sql, params) => pool.query(sql, params),
      since: options.since,
      publicationQueueMaxAgeMs: options.publicationQueueMaxAgeMs
    }),
    attempts: options.attempts,
    intervalMs: options.intervalMs
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!result.ok) process.exitCode = 1;
} finally {
  await pool.end();
}

function parseArgs(args) {
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    values[args[index]] = args[index + 1];
  }
  const since = values["--since"];
  if (!since) throw new Error("--since is required");
  return {
    since,
    publicationQueueMaxAgeMs: Number(values["--publication-queue-max-age-ms"] || 5 * 60 * 1000),
    attempts: readPositiveInteger(values["--attempts"], 1, "attempts"),
    intervalMs: readNonNegativeInteger(values["--interval-ms"], 0, "interval-ms")
  };
}

async function waitForWorkerJobAcceptance({ check, attempts, intervalMs }) {
  const run = withRetry(async () => {
    const result = await check();
    if (result.ok) return result;
    const error = new Error("Worker job acceptance is still pending");
    error.result = result;
    error.retryable = result.contractFailures.length === 0 && result.unregisteredActive.length === 0;
    throw error;
  }, {
    maxAttempts: attempts,
    baseDelayMs: intervalMs,
    backoff: "fixed",
    shouldRetry: (error) => error?.retryable === true
  });
  try {
    return await run();
  } catch (error) {
    if (error?.result) return error.result;
    throw error;
  }
}

function readPositiveInteger(value, fallback, name) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`Invalid ${name}`);
  return parsed;
}

function readNonNegativeInteger(value, fallback, name) {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Invalid ${name}`);
  return parsed;
}
