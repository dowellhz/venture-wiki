#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStdout, writeStderr } = cliOutput;
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const {
  loadEnvFile,
  getRuntimeEnvValue
} = require("../shared/runtime-config.js");
const {
  createPostgresRepairBackfillDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  verifyDeploymentWriteTarget
} = require("./deployment-write-guard.js");
const {
  buildCompanyProfileRemediationCanaryPreview
} = require("../company/company-profile-remediation-canary-service.js");
const {
  createIngestWorkerRuntimeDeps
} = require("./ingest-worker-runtime-deps.js");
const {
  createCompanyEntryAutoRemediationService
} = require("../entry/company-entry-auto-remediation-service.js");
const {
  createCompanyEntryRemediationStateService
} = require("../company/company-entry-remediation-state-service.js");

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    printHelp();
    return;
  }
  validateOptions(options);
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({
      rootDir,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }

  await loadEnvFile(path.join(rootDir, ".env"));
  const previews = await readPreviews(options);
  if (!options.execute) {
    writeJson({
      ok: true,
      mode: "dry-run",
      total: previews.length,
      eligible: previews.filter((item) => item.eligible).length,
      previews
    });
    return;
  }
  const ineligible = previews.filter((item) => !item.eligible);
  if (ineligible.length) {
    throw new Error(`Canary preview rejected ${ineligible.length} entry or entries`);
  }

  const runtime = await createRuntime();
  try {
    const service = createRemediationService(runtime, options);
    const results = [];
    for (const preview of previews) {
      const version = await runtime.entryVersionApiService.recordEntryVersionFromState(
        preview.entryId,
        {
          actor: options.actor,
          reason: `Profile V2 自动补证 Canary 前快照：${options.targetSections.join("、")}`,
          source: "company_profile_v2_remediation_canary_before"
        }
      );
      if (version?.ok !== true) {
        results.push({
          ok: false,
          status: "version_snapshot_failed",
          entryId: preview.entryId,
          error: version?.error || "Pre-canary version snapshot failed"
        });
        continue;
      }
      writeStdout(`[company-remediation-canary] start entryId=${preview.entryId}`);
      const result = await service.remediateEntry({
        entryId: preview.entryId,
        actor: options.actor,
        qualityProfile: "company_profile_v2",
        remediationPlan: preview.remediationPlan,
        context: {
          reportProgress(event) {
            writeStdout(
              `[company-remediation-canary] ${preview.entryId} `
              + `${event.stage || ""} ${event.message || ""}`.trim()
            );
          }
        }
      });
      results.push({
        ...result,
        entryId: result.entryId || preview.entryId,
        preCanaryVersionId: version.id,
        preCanaryVersionNo: version.versionNo
      });
      writeStdout(
        `[company-remediation-canary] finish entryId=${preview.entryId} `
        + `status=${result.status || (result.ok ? "ok" : "failed")} `
        + `attempts=${result.attempts || 0}`
      );
    }
    writeJson(summarizeResults(results, previews));
  } finally {
    await runtime.postgresWikiStore?.close?.();
  }
}

async function readPreviews(options) {
  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  try {
    const previews = [];
    for (const entryId of options.entryIds) {
      const entry = await store.readEntryById(entryId);
      previews.push(entry
        ? buildCompanyProfileRemediationCanaryPreview(entry, {
          targetSections: options.targetSections
        })
        : {
          entryId,
          title: "",
          eligible: false,
          issues: ["entry_not_found"],
          warningCodes: [],
          availableTargetSections: [],
          missingTargetSections: [],
          requestedTargetSections: options.targetSections,
          remediationPlan: null
        });
    }
    return previews;
  } finally {
    await store.close?.().catch(() => {});
  }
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

function createRemediationService(runtime, options) {
  const remediationStateService = createCompanyEntryRemediationStateService({
    readEntry: (entryId) => runtime.postgresWikiStore.readEntryById(entryId),
    updateAutoRemediationState: (entryId, value, commandOptions) => (
      runtime.postgresWikiStore.updateCompanyAutoRemediationState(entryId, value, commandOptions)
    ),
    now: runtime.now
  });
  return createCompanyEntryAutoRemediationService({
    entryWorkflowService: runtime.entryWorkflowService,
    deferEntryRemediation: remediationStateService.deferEntryRemediation,
    completeEntryRemediation: remediationStateService.completeEntryRemediation,
    readEntry: (entryId) => runtime.postgresWikiStore.readEntryById(entryId),
    appendAuditEvent: runtime.appendAuditEvent,
    maxAttempts: options.maxAttempts
  });
}

function summarizeResults(results, previews) {
  return {
    ok: results.every((item) => item.ok),
    mode: "execute",
    total: results.length,
    published: results.filter((item) => item.status === "published").length,
    deferred: results.filter((item) => item.status === "deferred").length,
    failed: results.filter((item) => item.ok === false).length,
    targetSections: previews[0]?.requestedTargetSections || [],
    results
  };
}

function parseArgs(argv = []) {
  const result = {
    execute: false,
    entryIds: [],
    targetSections: [],
    maxAttempts: 1,
    expectedCommit: "",
    actor: "公司画像 V2 自动补证 Canary",
    help: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--execute") result.execute = true;
    else if (key === "--dry-run") result.execute = false;
    else if (key === "--help" || key === "-h") result.help = true;
    else if (["--entry-id", "--target-section", "--max-attempts", "--expected-commit", "--actor"].includes(key)) {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new Error(`${key} requires a value`);
      if (key === "--entry-id") result.entryIds.push(value);
      else if (key === "--target-section") result.targetSections.push(value);
      else if (key === "--max-attempts") {
        result.maxAttempts = Math.max(1, Math.min(2, Number(value) || 1));
      } else if (key === "--expected-commit") result.expectedCommit = value;
      else if (key === "--actor") result.actor = value;
    } else {
      throw new Error(`Unknown argument: ${key}`);
    }
  }
  result.entryIds = uniqueStrings(result.entryIds);
  result.targetSections = uniqueStrings(result.targetSections);
  return result;
}

function validateOptions(options) {
  if (!options.entryIds.length) throw new Error("At least one --entry-id is required");
  if (options.entryIds.length > 3) throw new Error("Canary is limited to at most 3 entry ids");
  if (options.targetSections.length > 2) {
    throw new Error("Canary is limited to at most 2 target sections");
  }
  if (options.execute && !options.targetSections.length) {
    throw new Error("--execute requires at least one explicit --target-section");
  }
}

function printHelp() {
  writeStdout([
    "Usage: node scripts/remediate-company-entries.mjs --entry-id ID [--target-section 栏目] [--dry-run]",
    "       node scripts/remediate-company-entries.mjs --execute --expected-commit SHA --entry-id ID --target-section 栏目",
    "",
    "Default mode is read-only dry-run. Execute requires the exact deployed main commit.",
    "Canary execution is limited to 3 entries, 2 currently missing core sections, and 2 attempts.",
    "Every executed entry receives a recoverable version snapshot before remediation."
  ].join("\n"));
}

function readPositiveIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function uniqueStrings(values = []) {
  return Array.from(new Set(
    values.map((item) => String(item || "").trim()).filter(Boolean)
  ));
}

export {
  main,
  parseArgs,
  readPreviews,
  summarizeResults,
  validateOptions
};

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}
