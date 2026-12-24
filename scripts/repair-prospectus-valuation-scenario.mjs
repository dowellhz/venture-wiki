#!/usr/bin/env node

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createEntryVersionApiService } = require("../entry/entry-version-api-service.js");
const { createProspectusAnalysisService } = require("../industry-prospectus/prospectus-analysis-service.js");
const { createProspectusReportFactAuditService } = require("../industry-prospectus/prospectus-report-fact-audit-service.js");
const { createProspectusStorePort } = require("../industry-prospectus/prospectus-store-port.js");
const { createProspectusValuationRepairService } = require("../industry-prospectus/prospectus-valuation-repair-service.js");
const { createServerPaths } = require("../server/server-paths.js");
const { writeStderr, writeStdout } = require("../shared/cli-output.js");
const { getRuntimeEnvValue, getModelConfig, loadEnvFile } = require("../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function parseArgs(argv = []) {
  const options = { apply: false, entryId: "", prospectusId: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] || "");
    if (arg === "--apply") options.apply = true;
    else if (arg === "--entry-id") options.entryId = String(argv[++index] || "").trim();
    else if (arg.startsWith("--entry-id=")) options.entryId = arg.slice(11).trim();
    else if (arg === "--prospectus-id") options.prospectusId = String(argv[++index] || "").trim();
    else if (arg.startsWith("--prospectus-id=")) options.prospectusId = arg.slice(16).trim();
    else if (arg === "--help" || arg === "-h") options.help = true;
  }
  return options;
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help || !options.entryId || !options.prospectusId) {
    writeStdout("Usage: node scripts/repair-prospectus-valuation-scenario.mjs --entry-id ID --prospectus-id ID [--apply]");
    return;
  }
  const paths = createServerPaths(repoRoot, process.env);
  await loadEnvFile(paths.envFile);
  const entryContentStore = createEntryContentStore({ dataDir: paths.dataDir });
  const store = createPostgresRepairBackfillDataAccess({ entryContentStore, appendAuditEvent: async () => {} });
  const appendAuditEvent = (type, detail) => store.recordAuditEvent?.({
    id: `audit_prospectus_valuation_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    at: new Date().toISOString(),
    detail
  });
  const structuredJsonModelService = createStructuredJsonModelService({ readRuntimeEnv: getRuntimeEnvValue, getModelConfig, appendAuditEvent, signalWithTimeout });
  const factAuditService = createProspectusReportFactAuditService({ structuredJsonModelService });
  const analysisService = createProspectusAnalysisService({ structuredJsonModelService, factAuditService, appendAuditEvent });
  const entryVersionService = createEntryVersionApiService({ postgresWikiStore: store, appendAuditEvent });
  const prospectusStore = createProspectusStorePort(store);
  const repairService = createProspectusValuationRepairService({
    analysisService,
    factAuditService,
    entryStore: store,
    prospectusStore,
    entryVersionService,
    appendAuditEvent
  });
  try {
    const result = await repairService.repairPublishedValuation(options, {});
    writeStdout(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally {
    await store.close?.();
  }
}

function signalWithTimeout(parentSignal, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const abort = () => controller.abort();
  if (parentSignal?.aborted) controller.abort();
  else parentSignal?.addEventListener?.("abort", abort, { once: true });
  return {
    signal: controller.signal,
    clear() {
      clearTimeout(timeout);
      parentSignal?.removeEventListener?.("abort", abort);
    }
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    writeStderr(error?.message || String(error || ""));
    process.exit(1);
  });
}
