#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { loadEnvFile } = require("../shared/runtime-config.js");
const {
  createPostgresFundingCorrectionRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createUsCompanyRelationProjectionQueueService
} = require("../content-relation/us-company-relation-projection-queue-service.js");
const {
  createUsCompanyFundingCorrectionService
} = require("../us-company/funding/funding-correction-service.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return printHelp();
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({ rootDir: ROOT_DIR, expectedCommit: options.expectedCommit });
    if (!guard.ok) throw new Error(guard.error);
  }
  const correction = readCorrectionFile(options.file, { rootDir: ROOT_DIR });
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const runtimeStorage = createPostgresFundingCorrectionRuntimeStorage({});
  const store = runtimeStorage.dataAccess;
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const appendAuditEvent = async (type, detail) => store.recordAuditEvent?.({
    id: `audit_us_funding_correction_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    at: new Date().toISOString(),
    detail
  });
  try {
    await store.ensureSchema();
    const relationQueue = createUsCompanyRelationProjectionQueueService({
      repository: runtimeStorage.contentRelationRepository,
      appendAuditEvent
    });
    const service = createUsCompanyFundingCorrectionService({
      store,
      appendAuditEvent,
      enqueueRelationProjection: relationQueue.enqueueUsCompany
    });
    const result = await service.correct(correction, {
      execute: options.execute,
      actor: options.actor,
      reason: options.reason
    });
    writeStdout(JSON.stringify({ mode: options.execute ? "execute" : "dry-run", ...result }, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally {
    await store.close?.().catch(() => {});
  }
}

function parseArgs(argv = []) {
  const options = {
    execute: false,
    expectedCommit: "",
    file: "",
    actor: "scripts/correct-us-company-funding",
    reason: "修正累计融资误识别",
    help: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--file") options.file = String(argv[++index] || "").trim();
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--actor") options.actor = String(argv[++index] || "").trim() || options.actor;
    else if (arg === "--reason") options.reason = String(argv[++index] || "").trim() || options.reason;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (options.help) return options;
  if (!options.file) throw new Error("--file is required");
  if (options.execute && !/^[a-f0-9]{40}$/i.test(options.expectedCommit)) {
    throw new Error("--execute requires an exact --expected-commit");
  }
  return options;
}

function readCorrectionFile(filePath = "", { rootDir = ROOT_DIR } = {}) {
  const resolved = path.resolve(rootDir, String(filePath || ""));
  const value = JSON.parse(fs.readFileSync(resolved, "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("correction file must contain one JSON object");
  }
  if (!String(value.companyId || "").trim()) throw new Error("correction file requires companyId");
  if (!Array.isArray(value.fundingEvents) || !value.fundingEvents.length) {
    throw new Error("correction file requires fundingEvents");
  }
  return value;
}

function printHelp() {
  writeStdout([
    "Usage: node scripts/correct-us-company-funding.js --file correction.json [--dry-run]",
    "       node scripts/correct-us-company-funding.js --file correction.json --execute --expected-commit SHA",
    "",
    "Dry-run is the default. Execute mode requires the exact deployed origin/main commit."
  ].join("\n"));
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, readCorrectionFile };
