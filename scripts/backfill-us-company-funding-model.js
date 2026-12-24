#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createUsCompanyFundingService } = require("../us-company/funding/us-company-funding-service.js");
const { createFundingProjectionDriftService } = require("../us-company/funding/funding-projection-drift-service.js");
const { verifyContentRelationWriteTarget } = require("./content-relation-operation-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");

async function main() {
  const options = parseArgs(process.argv.slice(2));
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  if (options.execute) {
    const guard = verifyContentRelationWriteTarget({
      rootDir: ROOT_DIR,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    await store.ensureSchema();
    const records = selectRecords(await store.readUsCompanyRecords(), options);
    const results = [];
    for (const company of records) results.push(await backfillCompany(company, { store, execute: options.execute }));
    const summary = summarizeResults(results);
    await store.recordAuditEvent?.({
      id: `audit_us_funding_backfill_${Date.now().toString(36)}`,
      type: "us_company.funding_model.backfill",
      at: new Date().toISOString(),
      detail: { mode: options.execute ? "execute" : "dry-run", ...summary }
    });
    writeStdout(JSON.stringify({ ok: true, mode: options.execute ? "execute" : "dry-run", ...summary, results }, null, 2));
    if (options.failOnDrift && summary.drifted > 0) process.exitCode = 2;
  } finally {
    await store.close?.().catch(() => {});
  }
}

async function backfillCompany(company = {}, {
  store,
  execute = false,
  fundingService = createUsCompanyFundingService(),
  driftService = createFundingProjectionDriftService({ fundingService })
} = {}) {
  const drift = driftService.compare(company);
  const next = fundingService.apply(company);
  const origins = new Set(next.fundingClaims.map((claim) => claim.metadata?.sourceOrigin).filter(Boolean));
  const summary = {
    companyId: company.id,
    title: company.title,
    claims: next.fundingClaims.length,
    canonicalEvents: next.canonicalFundingEvents.length,
    sourceRevision: next.fundingProjection.sourceRevision,
    changed: company.fundingProjection?.sourceRevision !== next.fundingProjection.sourceRevision,
    drifted: drift.drifted,
    mismatchCount: drift.mismatchCount,
    mismatches: drift.mismatches.slice(0, 20),
    sourceMode: origins.has("structured_funding_event") ? "structured" : next.fundingClaims.length ? "authoritative" : "empty"
  };
  if (!execute) return summary;
  const recordResult = await store.upsertUsCompanyRecord(next, { companyId: company.id, updatedAt: company.updatedAt });
  if (recordResult?.ok === false) return { ...summary, ok: false, error: recordResult.error };
  const bundleResult = await store.replaceUsCompanyFundingBundle(company.id, {
    claims: next.fundingClaims,
    canonicalEvents: next.canonicalFundingEvents,
    projection: next.fundingProjection
  });
  return { ...summary, ok: bundleResult?.ok !== false, error: bundleResult?.error || "" };
}

function parseArgs(argv = []) {
  const options = { execute: false, failOnDrift: false, ids: [], limit: 0, expectedCommit: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--fail-on-drift") options.failOnDrift = true;
    else if (arg === "--id" && argv[index + 1]) options.ids.push(argv[++index]);
    else if (arg === "--limit" && argv[index + 1]) options.limit = Math.max(0, Number(argv[++index]) || 0);
    else if (arg === "--expected-commit" && argv[index + 1]) options.expectedCommit = String(argv[++index] || "").trim();
  }
  return options;
}

function summarizeResults(results = []) {
  return {
    total: results.length,
    changed: results.filter((item) => item.changed).length,
    drifted: results.filter((item) => item.drifted).length,
    structured: results.filter((item) => item.sourceMode === "structured").length,
    authoritative: results.filter((item) => item.sourceMode === "authoritative").length,
    empty: results.filter((item) => item.sourceMode === "empty").length,
    failed: results.filter((item) => item.ok === false).length
  };
}

function selectRecords(records = [], options = {}) {
  const ids = new Set(options.ids || []);
  const selected = ids.size ? records.filter((record) => ids.has(record.id)) : records;
  return options.limit ? selected.slice(0, options.limit) : selected;
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = { backfillCompany, parseArgs, selectRecords, summarizeResults };
