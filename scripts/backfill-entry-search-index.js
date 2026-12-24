#!/usr/bin/env node
"use strict";

const path = require("node:path");
const {
  loadEnvFile
} = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const {
  createEntrySearchIndexBackfillService
} = require("../entry/entry-search-index-backfill-service.js");
const { createPersistentJobStore } = require("../storage/jobs/job-store.js");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const {
  createPostgresEntrySearchIndexBackfillRepository
} = require("../storage/postgres/entry-search/postgres-entry-search-index-backfill-repository.js");
const {
  createPostgresRepairBackfillDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  verifyContentRelationWriteTarget
} = require("./content-relation-operation-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv = []) {
  const options = {
    execute: false,
    entryIds: [],
    entryType: "",
    limit: 5,
    expectedCommit: ""
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--entry-id") {
      options.entryIds.push(String(argv[index += 1] || "").trim());
    } else if (arg === "--entry-type") {
      options.entryType = String(argv[index += 1] || "").trim();
    } else if (arg === "--limit") {
      options.limit = clampInteger(argv[index += 1], 5, 1, 20);
    } else if (arg === "--expected-commit") {
      options.expectedCommit = String(argv[index += 1] || "").trim();
    }
  }
  options.entryIds = Array.from(new Set(options.entryIds.filter(Boolean)));
  return options;
}

async function runBackfill({ service, options, output = writeStdout } = {}) {
  const result = await service.run(options);
  output(JSON.stringify(result, null, 2));
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.execute) {
    const guard = verifyContentRelationWriteTarget({
      rootDir: ROOT_DIR,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const postgresWikiStore = createPostgresRepairBackfillDataAccess({});
  if (!postgresWikiStore.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const appendAuditEvent = async (type, detail = {}) => {
    await postgresWikiStore.recordAuditEvent?.({
      id: `audit_entry_search_backfill_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      type,
      at: new Date().toISOString(),
      detail
    });
  };
  try {
    await postgresWikiStore.ensureSchema();
    const persistentJobStore = createPersistentJobStore({
      postgresWikiStore,
      backend: "postgres"
    });
    const { enqueuePersistedJob } = createJobManager({
      id: (prefix = "job") => `${prefix}_${Date.now().toString(36)}`,
      appendAuditEvent,
      jobStore: persistentJobStore
    });
    const service = createEntrySearchIndexBackfillService({
      repository: createPostgresEntrySearchIndexBackfillRepository({
        postgresWikiStore
      }),
      readEntryById: (entryId) => postgresWikiStore.readEntryById(entryId),
      enqueuePersistedJob,
      appendAuditEvent
    });
    const result = await runBackfill({ service, options });
    if (result?.ok === false) process.exitCode = 1;
  } finally {
    await postgresWikiStore.close?.().catch(() => {});
  }
}

function clampInteger(value, fallback, minimum, maximum) {
  const parsed = Number.parseInt(value, 10);
  const resolved = Number.isInteger(parsed) ? parsed : fallback;
  return Math.max(minimum, Math.min(resolved, maximum));
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  runBackfill
};
