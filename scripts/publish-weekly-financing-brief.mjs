#!/usr/bin/env node

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { parseFlagArgs } = require("../shared/cli-args.js");
const { getRuntimeEnvValue, loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresReportingDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createNodeFileStorage } = require("../shared/node-file-storage.js");
const {
  createWeeklyFinancingBriefPublicationService
} = require("../weekly-financing/weekly-financing-brief-publication-service.js");

export async function runWeeklyFinancingBriefPublication({
  args: suppliedArgs = null,
  argv = [],
  rootDir = repoRoot,
  write = writeStdout
} = {}) {
  const args = suppliedArgs || parseFlagArgs(argv);
  const from = String(args.from || "").trim();
  const to = String(args.to || "").trim();
  const id = String(args.id || (from && to ? `weekly_financing_brief_${from}_${to}` : "")).trim();
  const outputDir = path.resolve(rootDir, args.dir || args.outputDir || args["output-dir"]
    || path.join("data", "weekly-financing", from && to ? `${from}_${to}` : ""));
  if (!id || !from || !to) throw new Error("--from and --to are required");
  const store = createPostgresReportingDataAccess({
    appendAuditEvent: async () => {},
    entryContentStore: createEntryContentStore({ dataDir: path.resolve(rootDir, "data") })
  });
  try {
    if (!store.isEnabled?.()) throw new Error("Postgres is not configured; DATABASE_URL is required.");
    const result = await createWeeklyFinancingBriefPublicationService({
      store,
      storage: createNodeFileStorage(),
      rootDir,
      durableDeliveryEnabled: () => getRuntimeEnvValue("WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED") === "1"
    }).publish({ id, from, to, title: args.title, outputDir });
    if (result?.ok === false) throw retainedError(result.error || "Failed to publish weekly financing brief", result);
    write(`published=${result.entryId}`);
    write(`title=${result.entry.title}`);
    write(`type=${result.entry.type}`);
    write(`events=${result.entry.weeklyFinancing.eventCount} cn=${result.entry.weeklyFinancing.cnEvents} overseas=${result.entry.weeklyFinancing.overseasEvents}`);
    return result;
  } finally {
    await store.close?.().catch(() => {});
  }
}

function retainedError(message, result) {
  const error = new Error(message);
  error.result = result;
  error.retained = true;
  return error;
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});
  await runWeeklyFinancingBriefPublication({ argv: process.argv.slice(2) }).catch((error) => {
    writeStderr(error?.message || String(error));
    process.exitCode = 1;
  });
}
