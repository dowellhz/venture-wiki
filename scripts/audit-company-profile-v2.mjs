#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";
import postgresStore from "../storage/data-access/postgres-runtime-data-access.js";
import auditService from "../shared-company/company-profile-audit-service.js";
import readinessService from "../shared-company/company-profile-write-readiness-service.js";
import companyProfileAdapter from "../company/company-profile-adapter.js";
import usCompanyProfileAdapter from "../us-company/us-company-profile-adapter.js";

const { loadEnvFile } = runtimeConfig;
const { writeStdout, writeStderr } = cliOutput;
const { createPostgresAuditQueryDataAccess } = postgresStore;
const { auditCompanyProfileRecords } = auditService;
const { evaluateCompanyProfileWriteReadiness } = readinessService;
const { applyCompanyProfileProjection } = companyProfileAdapter;
const { applyUsCompanyProfileProjection } = usCompanyProfileAdapter;
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv = []) {
  const options = {
    library: "all",
    limit: 20,
    requireWriteReady: false,
    help: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--library") options.library = String(argv[++index] || "").trim();
    else if (arg === "--limit") options.limit = Math.max(0, Number.parseInt(argv[++index], 10) || 0);
    else if (arg === "--require-write-ready") options.requireWriteReady = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!["all", "company", "overseas"].includes(options.library)) {
    throw new Error("--library must be one of: all, company, overseas");
  }
  return options;
}

function printHelp() {
  writeStdout([
    "Usage: node scripts/audit-company-profile-v2.mjs [--library all|company|overseas] [--limit N] [--require-write-ready]",
    "",
    "Runs a read-only CompanyProfileV2 shadow audit.",
    "It never writes entries, companies, candidates, sources, versions, or audit events.",
    "--require-write-ready exits non-zero unless an all-library, full audit passes the write gate."
  ].join("\n"));
}

async function runAudit(store, options = {}) {
  const reports = {};
  if (options.library !== "overseas") {
    reports.company = auditCompanyProfileRecords(
      await store.readEntriesByType("公司"),
      {
        library: "company",
        limit: options.limit,
        projectRecord: applyCompanyProfileProjection
      }
    );
  }
  if (options.library !== "company") {
    reports.overseas = auditCompanyProfileRecords(
      await store.readUsCompanyRecords(),
      {
        library: "overseas",
        limit: options.limit,
        projectRecord: applyUsCompanyProfileProjection
      }
    );
  }
  return {
    ok: true,
    mode: "read-only-shadow",
    generatedAt: new Date().toISOString(),
    writeReadiness: evaluateCompanyProfileWriteReadiness(reports, options),
    reports
  };
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    printHelp();
    return;
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const store = createPostgresAuditQueryDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    const result = await runAudit(store, options);
    writeStdout(JSON.stringify(result, null, 2));
    if (shouldFailWriteReadiness(result, options)) process.exitCode = 1;
  } finally {
    await store.close?.().catch(() => {});
  }
}

function shouldFailWriteReadiness(result, options = {}) {
  return Boolean(options.requireWriteReady && result?.writeReadiness?.ready !== true);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}

export {
  main,
  parseArgs,
  runAudit,
  shouldFailWriteReadiness
};
