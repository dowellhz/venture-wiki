#!/usr/bin/env node
"use strict";
const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { createPostgresAuditQueryDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");

function parseArgs(argv) {
  const options = { limit: 100, afterTaskId: "" };
  const seen = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (seen.has(flag)) throw new TypeError(`Duplicate option: ${flag}`);
    seen.add(flag);
    if (flag === "--artifacts") { options.artifacts = true; continue; }
    if (flag === "--help") { options.help = true; continue; }
    if (!["--limit", "--after-task-id"].includes(flag)) throw new TypeError(`Unknown option: ${flag}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new TypeError(`Missing value: ${flag}`);
    if (flag === "--limit") {
      if (!/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > 1000) throw new TypeError("Limit must be 1..1000");
      options.limit = Number(value);
    } else {
      if (value.length > 1024) throw new TypeError("Cursor exceeds 1024 characters");
      options.afterTaskId = value;
    }
  }
  if (options.artifacts && options.limit > 100) throw new TypeError("Artifact limit must be 1..100");
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return writeStdout("Usage: node scripts/inspect-radar-model-budgets.js [--limit 100] [--after-task-id <cursor>] [--artifacts]\nRead-only ledger page; token reservations are not invoices. Artifact pages show retained payload bytes and charged capacity, not reclaimable disk space.");
  await loadEnvFile(path.resolve(__dirname, "..", ".env"));
  const store = createPostgresAuditQueryDataAccess({});
  try {
    if (!store.isEnabled()) throw new Error("Postgres is disabled");
    const result = await (options.artifacts ? store.readTaskArtifactObservations(options) : store.readRadarModelBudgetObservations(options));
    writeStdout(JSON.stringify(result, null, 2));
    if (!result.ok || result.invalidRecords > 0) process.exitCode = 1;
  } finally { await store.close(); }
}
if (require.main === module) main().catch(error => { writeStderr(error); process.exitCode = 1; });
module.exports = { parseArgs };
