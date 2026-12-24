#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { getModelConfig, loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { isAbortError, signalWithTimeout } = require("../storage/jobs/job-abort.js");
const {
  createFundingParticipantReviewAiService
} = require("../shared-company/funding/funding-participant-review-ai-service.js");
const {
  createUsCompanyFundingParticipantReviewService
} = require("../us-company/funding/funding-participant-review-service.js");
const {
  createUsCompanyFundingParticipantRepairService
} = require("../us-company/funding/funding-participant-repair-service.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const MAX_EXECUTE_TARGETS = 20;

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({
      rootDir: ROOT_DIR,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const appendAuditEvent = async (type, detail) => store.recordAuditEvent?.({
    id: `audit_us_funding_participant_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    at: new Date().toISOString(),
    detail
  });
  try {
    await store.ensureSchema();
    const aiReviewService = createFundingParticipantReviewAiService({
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout,
      isAbortError
    });
    const reviewService = createUsCompanyFundingParticipantReviewService({
      reviewCompanyFunding: aiReviewService.reviewCompanyFunding,
      appendAuditEvent
    });
    const repairService = createUsCompanyFundingParticipantRepairService({
      store,
      reviewService,
      appendAuditEvent
    });
    const targets = selectTargets(await store.readUsCompanyRecords(), options);
    const results = [];
    for (const company of targets) {
      const result = await repairService.repairCompany({
        companyId: company.id,
        execute: options.execute,
        actor: "scripts/repair-us-company-funding-participants"
      });
      results.push(summarizeResult(company, result));
    }
    writeStdout(JSON.stringify({
      ok: results.every((result) => result.ok),
      mode: options.execute ? "execute" : "dry-run",
      total: results.length,
      written: results.filter((result) => result.written).length,
      blocked: results.filter((result) => result.status === "blocked").length,
      results
    }, null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
}

function parseArgs(argv = []) {
  const options = {
    execute: false,
    all: false,
    ids: [],
    names: [],
    limit: 20,
    expectedCommit: "",
    help: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--all") options.all = true;
    else if (arg === "--id") options.ids.push(String(argv[++index] || "").trim());
    else if (arg === "--name") options.names.push(String(argv[++index] || "").trim());
    else if (arg === "--limit") options.limit = Math.max(1, Number.parseInt(argv[++index], 10) || 1);
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--help" || arg === "-h") options.help = true;
  }
  options.ids = options.ids.filter(Boolean);
  options.names = options.names.filter(Boolean);
  if (!options.help && !options.all && !options.ids.length && !options.names.length) {
    throw new Error("Choose --all, --id, or --name");
  }
  if (options.execute && !options.ids.length && !options.names.length) {
    throw new Error("--execute requires explicit --id or --name targets");
  }
  if (options.execute && options.limit > MAX_EXECUTE_TARGETS) {
    throw new Error(`--execute supports at most ${MAX_EXECUTE_TARGETS} targets per run`);
  }
  if (options.execute && !/^[a-f0-9]{40}$/i.test(options.expectedCommit)) {
    throw new Error("--execute requires an exact --expected-commit");
  }
  return options;
}

function selectTargets(companies = [], options = {}) {
  const ids = new Set((options.ids || []).map(normalizeLookup));
  const names = new Set((options.names || []).map(normalizeLookup));
  return (Array.isArray(companies) ? companies : [])
    .filter((company) => (
      options.all
      || ids.has(normalizeLookup(company.id))
      || [company.title, company.nameEn, company.companyName].some((name) => names.has(normalizeLookup(name)))
    ))
    .slice(0, options.limit);
}

function summarizeResult(company = {}, result = {}) {
  return {
    id: company.id || "",
    title: company.title || company.nameEn || "",
    ok: result.ok === true,
    status: result.status || "",
    written: Boolean(result.written),
    reviewStatus: result.reviewStatus || "",
    reviewedEventIds: result.reviewedEventIds || [],
    unresolvedEventIds: result.unresolvedEventIds || [],
    beforeRevision: result.beforeRevision || "",
    afterRevision: result.afterRevision || "",
    versionId: result.versionId || "",
    error: result.error || ""
  };
}

function normalizeLookup(value = "") {
  return String(value || "").trim().toLowerCase();
}

function printHelp() {
  writeStdout([
    "Usage: node scripts/repair-us-company-funding-participants.js [--dry-run] [--all|--id ID|--name NAME] [--limit N]",
    "       node scripts/repair-us-company-funding-participants.js --execute --id ID|--name NAME --expected-commit SHA",
    "",
    "Dry-run is the default. Execute mode requires explicit targets and the exact deployed main commit."
  ].join("\n"));
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, selectTargets, summarizeResult };
