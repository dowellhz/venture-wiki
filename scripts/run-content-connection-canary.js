#!/usr/bin/env node
"use strict";

const path = require("node:path");
const {
  getContentRelationConfig,
  getModelConfig,
  loadEnvFile
} = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { signalWithTimeout } = require("../storage/jobs/job-abort.js");
const {
  createPostgresContentRelationCanaryRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createContentRelationService } = require("../content-relation/content-relation-service.js");
const {
  verifyContentRelationWriteTarget
} = require("./content-relation-operation-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");

function parseArgs(argv = []) {
  const options = {
    execute: false,
    limit: 5,
    recentDays: 30,
    scope: "recent_industry",
    expectedCommit: ""
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--limit") options.limit = clampInteger(argv[index += 1], 5, 1, 20);
    else if (arg === "--recent-days") options.recentDays = clampInteger(argv[index += 1], 30, 1, 365);
    else if (arg === "--scope") options.scope = String(argv[index += 1] || "").trim();
    else if (arg === "--expected-commit") {
      options.expectedCommit = String(argv[index += 1] || "").trim();
    }
  }
  return options;
}

async function runCanary({ service, options, output = writeStdout } = {}) {
  const result = options.execute
    ? await service.runConnectionCanary(options)
    : await service.previewConnectionCanary(options);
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
  const { dataAccess: store, contentRelationRepository } =
    createPostgresContentRelationCanaryRuntimeStorage({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const appendAuditEvent = async (type, detail) => store.recordAuditEvent?.({
    id: `audit_content_connection_canary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    at: new Date().toISOString(),
    detail
  });
  try {
    await store.ensureSchema();
    const service = createContentRelationService({
      postgresWikiStore: store,
      repository: contentRelationRepository,
      config: getContentRelationConfig(),
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout
    });
    const result = await runCanary({ service, options });
    if (result?.ok === false) {
      writeStderr(result.error || "Content connection canary failed.");
      process.exitCode = 1;
    }
  } finally {
    await store.close?.().catch(() => {});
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
  runCanary
};
