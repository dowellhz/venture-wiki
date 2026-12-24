#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { writeStdout, writeStderr } = cliOutput;
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  buildCompanyProfileBackfillCandidate,
  publicBackfillResult,
  summarizeCompanyProfileBackfill
} = require("../shared-company/company-profile-backfill-service.js");
const {
  selectCompanyProfileRecords
} = require("../shared-company/company-profile-record-selection-service.js");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");
const {
  applyUsCompanyProfileProjection
} = require("../us-company/us-company-profile-adapter.js");
const {
  verifyDeploymentWriteTarget
} = require("./deployment-write-guard.js");
const { Result } = require("../shared/result.js");

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv = []) {
  const options = {
    execute: false,
    expectedCommit: "",
    ids: [],
    library: "all",
    limit: 0,
    help: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--id") options.ids.push(String(argv[++index] || "").trim());
    else if (arg === "--ids") options.ids.push(...String(argv[++index] || "").split(","));
    else if (arg === "--library") options.library = String(argv[++index] || "").trim();
    else if (arg === "--limit") options.limit = Math.max(0, Number.parseInt(argv[++index], 10) || 0);
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!["all", "company", "overseas"].includes(options.library)) {
    throw new Error("--library must be one of: all, company, overseas");
  }
  options.ids = Array.from(new Set(options.ids.map((id) => id.trim()).filter(Boolean)));
  if (options.execute && !options.ids.length && options.limit <= 0) {
    throw new Error("--execute requires --id/--ids or a positive --limit");
  }
  return options;
}

function printHelp() {
  writeStdout([
    "Usage: node scripts/backfill-company-profile-v2.mjs [--dry-run] [--execute --expected-commit SHA] [--library all|company|overseas] [--id ID] [--ids ID1,ID2] [--limit N]",
    "",
    "Default mode is dry-run and performs no writes or audit mutations.",
    "Use --library all --limit 20 for a 20 + 20 canary preview.",
    "Execute mode requires an exact deployed origin/main commit and an explicit id or limit."
  ].join("\n"));
}

async function runBackfill(store, options = {}) {
  const targets = [];
  if (options.library !== "overseas") {
    targets.push(...selectCompanyProfileRecords(
      await store.readEntriesByType("公司"),
      options
    ).map((record) => ({ library: "company", record })));
  }
  if (options.library !== "company") {
    targets.push(...selectCompanyProfileRecords(
      await store.readUsCompanyRecords(),
      options
    ).map((record) => ({ library: "overseas", record })));
  }
  const results = [];
  for (const target of targets) {
    const candidate = buildCompanyProfileBackfillCandidate(target.record, {
      library: target.library,
      projectRecord: target.library === "overseas"
        ? applyUsCompanyProfileProjection
        : applyCompanyProfileProjection
    });
    results.push(options.execute
      ? await writeCandidate(store, candidate)
      : publicBackfillResult(candidate));
  }
  const summary = summarizeCompanyProfileBackfill(results);
  if (options.execute) {
    await store.recordAuditEvent?.({
      id: `audit_company_profile_v2_backfill_${Date.now().toString(36)}`,
      type: "company.profile_v2.backfill",
      at: new Date().toISOString(),
      detail: {
        mode: "execute",
        library: options.library,
        limit: options.limit,
        ids: options.ids,
        ...summary
      }
    });
  }
  const payload = {
    mode: options.execute ? "execute" : "dry-run",
    ...summary,
    results
  };
  return summary.failed > 0
    ? Result.fail(`${summary.failed} backfill record(s) failed`, payload)
    : Result.ok(payload);
}

async function writeCandidate(store, candidate) {
  if (!candidate.changed) return publicBackfillResult(candidate);
  let versionRecorded = false;
  try {
    if (candidate.library === "company") {
      const committed = await store.commitCompanyProfileV2Backfill({
        before: candidate.before,
        nextEntry: candidate.next
      });
      return committed?.ok
        ? publicBackfillResult(candidate, { written: true, versionRecorded: true })
        : publicBackfillResult(candidate, {
            ok: false,
            error: committed?.error || "Company profile backfill command failed"
          });
    }
    const committed = await store.commitUsCompanyProfileV2Backfill({
      before: candidate.before,
      nextCompany: candidate.next
    });
    if (committed?.ok !== true) {
      return publicBackfillResult(candidate, {
        ok: false,
        error: committed?.error || "US company profile backfill command failed"
      });
    }
    return publicBackfillResult(candidate, { written: true, versionRecorded: true });
  } catch (error) {
    return publicBackfillResult(candidate, {
      ok: false,
      versionRecorded,
      error: error?.message || String(error)
    });
  }
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    printHelp();
    return;
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({
      rootDir: ROOT_DIR,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    writeStdout(JSON.stringify(await runBackfill(store, options), null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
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
  runBackfill,
  writeCandidate
};
