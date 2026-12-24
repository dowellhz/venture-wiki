#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const {
  createPostgresContentRelationCanaryRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createContentRelationService } = require("../content-relation/content-relation-service.js");
const {
  verifyContentRelationWriteTarget
} = require("./content-relation-operation-guard.js");

function parseArgs(argv = []) {
  const options = { execute: false, limit: 500, offset: 0, entryType: "", expectedCommit: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    if (arg === "--limit") options.limit = positiveInteger(argv[index += 1], 500);
    if (arg === "--offset") options.offset = nonNegativeInteger(argv[index += 1], 0);
    if (arg === "--entry-type") options.entryType = String(argv[index += 1] || "").trim();
    if (arg === "--expected-commit") options.expectedCommit = String(argv[index += 1] || "").trim();
  }
  return options;
}

async function runBackfill({ service, options, output = writeStdout } = {}) {
  const entryIds = await service.listEntryIds({
    limit: options.limit,
    offset: options.offset,
    entryType: options.entryType
  });
  if (!options.execute) {
    const preview = await previewBackfill(service, entryIds);
    if (preview.ok === false) return preview;
    output(JSON.stringify({ dryRun: true, ...preview.summary }, null, 2));
    return { ok: true, dryRun: true, queued: 0, entryIds, preview: preview.summary };
  }
  let queued = 0;
  for (const entryId of entryIds) {
    const result = await service.enqueueEntry(entryId, { actor: "content relation backfill" });
    if (result?.ok === false) return result;
    queued += 1;
  }
  output(`Queued ${queued} content relation projections.`);
  return { ok: true, dryRun: false, queued, entryIds };
}

async function previewBackfill(service, entryIds = []) {
  if (!service?.previewEntry) {
    return { ok: true, summary: { entries: entryIds.length, projectors: {}, emptyEntries: [] } };
  }
  const projectors = {};
  const emptyEntries = [];
  for (const entryId of entryIds) {
    const result = await service.previewEntry(entryId);
    if (result?.ok === false) return result;
    let assertionCount = 0;
    for (const projector of result.projectors || []) {
      const current = projectors[projector.projectorKey] || { entries: 0, nodes: 0, assertions: 0, evidence: 0 };
      current.entries += 1;
      current.nodes += Number(projector.nodes || 0);
      current.assertions += Number(projector.assertions || 0);
      current.evidence += Number(projector.evidence || 0);
      projectors[projector.projectorKey] = current;
      assertionCount += Number(projector.assertions || 0);
    }
    if (!assertionCount) emptyEntries.push(entryId);
  }
  return { ok: true, summary: { entries: entryIds.length, projectors, emptyEntries } };
}

async function main() {
  const rootDir = path.resolve(__dirname, "..");
  await loadEnvFile(path.join(rootDir, ".env"));
  const options = parseArgs(process.argv.slice(2));
  if (options.execute) {
    const guard = verifyContentRelationWriteTarget({
      rootDir,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) {
      writeStderr(guard.error);
      process.exitCode = 1;
      return;
    }
  }
  const { dataAccess: store, contentRelationRepository } =
    createPostgresContentRelationCanaryRuntimeStorage({});
  if (!store.isEnabled()) {
    writeStderr("Postgres is disabled: DATABASE_URL is not configured.");
    process.exitCode = 1;
    return;
  }
  const service = createContentRelationService({
    postgresWikiStore: store,
    repository: contentRelationRepository
  });
  const result = await runBackfill({
    service,
    options
  });
  if (result?.ok === false) {
    writeStderr(result.error || "Content relation backfill failed.");
    process.exitCode = 1;
  }
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function nonNegativeInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  previewBackfill,
  runBackfill
};
