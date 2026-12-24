#!/usr/bin/env node
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");

async function main() {
  const rootDir = path.resolve(__dirname, "..");
  await loadEnvFile(path.join(rootDir, ".env"));
  const auditFile = process.argv[2] || path.join(rootDir, "data/audit-log.jsonl");
  const content = await readFile(auditFile, "utf8").catch(() => "");
  const events = content
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  const store = createPostgresRepairBackfillDataAccess({});
  if (!store.isEnabled()) {
    writeStderr("Postgres is disabled: DATABASE_URL is not configured.");
    process.exitCode = 1;
    return;
  }
  const result = await store.importAuditEvents(events);
  if (!result?.ok) {
    writeStderr(result?.error || "Failed to import audit events.");
    process.exitCode = 1;
    return;
  }
  writeStdout(`Imported ${result.imported || 0} audit events from ${auditFile}`);
}

main().catch((error) => {
  writeStderr(error);
  process.exitCode = 1;
});
