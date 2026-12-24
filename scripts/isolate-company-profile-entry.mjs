#!/usr/bin/env node

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { writeJson, writeStderr, writeStdout } = cliOutput;
const { loadEnvFile, getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");
const { createIngestWorkerRuntimeDeps } = require("./ingest-worker-runtime-deps.js");
const {
  createCompanyProfileIsolationCommandService
} = require("../company/company-profile-isolation-command-service.js");

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    printHelp();
    return;
  }
  validateOptions(options);
  await loadEnvFile(path.join(rootDir, ".env"));
  const preview = await readPreview(options.entryId);
  if (!options.execute) {
    writeJson({ ok: true, mode: "dry-run", ...preview, isolation: buildIsolationPreview(options) });
    return;
  }
  const guard = verifyDeploymentWriteTarget({
    rootDir,
    expectedCommit: options.expectedCommit
  });
  if (!guard.ok) throw new Error(guard.error);

  const runtime = await createRuntime();
  try {
    const service = createCompanyProfileIsolationCommandService({
      readEntry: (entryId) => runtime.postgresWikiStore.readEntryById(entryId),
      updateCompanyProfileIsolation: (entryId, patch, commandOptions) => (
        runtime.postgresWikiStore.updateCompanyProfileIsolation(entryId, patch, commandOptions)
      ),
      now: runtime.now
    });
    const result = await service.isolateEntry(options);
    writeJson({ mode: "execute", ...result });
    if (result.ok !== true) process.exitCode = 1;
  } finally {
    await runtime.postgresWikiStore?.close?.().catch(() => {});
  }
}

async function readPreview(entryId) {
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    const entry = await store.readEntryById(entryId);
    if (!entry) throw new Error("Entry not found");
    if (entry.type !== "公司") throw new Error("Only company entries can be isolated");
    return {
      entryId: entry.id,
      title: entry.title || "",
      status: entry.status || "",
      currentIsolation: entry.companyProfileQuality?.isolation || null,
      contentPreservation: "published_entry_unchanged"
    };
  } finally {
    await store.close?.().catch(() => {});
  }
}

function buildIsolationPreview(options) {
  return {
    schemaVersion: 1,
    status: "active",
    code: options.code,
    reason: options.reason,
    severity: options.severity,
    actor: options.actor,
    retryable: true,
    evidenceRefs: options.evidenceRefs
  };
}

async function createRuntime() {
  const dataDir = path.join(rootDir, "data");
  return createIngestWorkerRuntimeDeps({
    rootDir,
    dataDir,
    stateFile: path.join(dataDir, "state.json"),
    auditFile: path.join(dataDir, "audit-log.jsonl"),
    materialsDir: path.join(dataDir, "materials"),
    readPositiveIntEnv
  });
}

function parseArgs(argv = []) {
  const result = {
    execute: false,
    entryId: "",
    code: "",
    reason: "",
    severity: "high",
    actor: "公司画像实体隔离",
    evidenceRefs: [],
    expectedCommit: "",
    help: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--execute") result.execute = true;
    else if (key === "--dry-run") result.execute = false;
    else if (key === "--help" || key === "-h") result.help = true;
    else if ([
      "--entry-id",
      "--code",
      "--reason",
      "--severity",
      "--actor",
      "--evidence-ref",
      "--expected-commit"
    ].includes(key)) {
      const value = String(argv[++index] || "").trim();
      if (!value || value.startsWith("--")) throw new Error(`${key} requires a value`);
      if (key === "--entry-id") result.entryId = value;
      else if (key === "--code") result.code = value;
      else if (key === "--reason") result.reason = value;
      else if (key === "--severity") result.severity = value;
      else if (key === "--actor") result.actor = value;
      else if (key === "--evidence-ref") result.evidenceRefs.push(value);
      else result.expectedCommit = value;
    } else {
      throw new Error(`Unknown argument: ${key}`);
    }
  }
  return result;
}

function validateOptions(options) {
  if (!options.entryId || !options.code || !options.reason) {
    throw new Error("--entry-id, --code and --reason are required");
  }
  if (!["critical", "high"].includes(options.severity)) {
    throw new Error("--severity must be critical or high");
  }
  if (options.execute && !options.expectedCommit) {
    throw new Error("--execute requires --expected-commit");
  }
}

function printHelp() {
  writeStdout([
    "Usage: node scripts/isolate-company-profile-entry.mjs --entry-id ID --code CODE --reason REASON [--dry-run]",
    "       node scripts/isolate-company-profile-entry.mjs --execute --expected-commit SHA --entry-id ID --code CODE --reason REASON",
    "",
    "Isolation preserves the published entry, records a recoverable version, blocks automatic remediation,",
    "and excludes the explicit high-risk record from write-readiness convergence calculations."
  ].join("\n"));
}

function readPositiveIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export {
  buildIsolationPreview,
  main,
  parseArgs,
  readPreview,
  validateOptions
};

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}
