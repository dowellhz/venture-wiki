#!/usr/bin/env node
"use strict";
const path = require("node:path");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { loadEnvFile, getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createSourceContentStore } = require("../storage/source/source-content-store.js");
const { createPostgresLintEntryWriter } = require("../storage/postgres/postgres-lint-entry-writer.js");
const { createPostgresLintSourceWriter } = require("../storage/postgres/postgres-lint-source-writer.js");
const { createIndustrySectionRepairService } = require("../entry/industry-section-repair-service.js");

main().catch(error => { writeStderr(error.message || String(error)); process.exitCode = 1; });

async function main() {
  const args = process.argv.slice(2);
  const entryId = args.find(arg => arg.startsWith("--entry-id="))?.slice(11);
  const sourceId = args.find(arg => arg.startsWith("--source-id="))?.slice(12);
  if (!entryId || !sourceId || args.some(arg => !arg.startsWith("--entry-id=") && !arg.startsWith("--source-id=") && !["--apply", "--dry-run"].includes(arg))
      || (args.includes("--apply") && args.includes("--dry-run"))) {
    throw new Error("Usage: node scripts/repair-industry-entry-sections.cjs --entry-id=<id> --source-id=<id> [--dry-run | --apply]");
  }
  const root = path.resolve(__dirname, "..");
  await loadEnvFile(path.join(root, ".env"));
  const dataDir = getRuntimeEnvValue("WIKI_DATA_DIR") || path.join(root, "data");
  const store = createPostgresRepairBackfillDataAccess({ entryContentStore: createEntryContentStore({ dataDir }) });
  try {
    if (!store.isEnabled()) throw new Error("此修复命令需要 Postgres 权威存储");
    const service = createIndustrySectionRepairService({
      readEntry: store.readEntryById, readSource: store.readSourceById,
      sourceContentStore: createSourceContentStore({ dataDir }),
      writeEntry: createPostgresLintEntryWriter(store), writeSource: createPostgresLintSourceWriter(store)
    });
    const result = await service.repair({ entryId, sourceId, apply: args.includes("--apply") });
    writeStdout(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally { await store.close(); }
}
