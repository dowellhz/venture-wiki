#!/usr/bin/env node

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";
import { parseArgs } from "../financing-trends/monthly-financing-report-io.mjs";
import {
  createMonthlyFinancingReportRunner
} from "../financing-trends/monthly-financing-report-runner.mjs";

const { writeStdout, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const {
  getModelConfig,
  getRuntimeEnvValue,
  loadEnvFile,
  setRuntimeEnvValue
} = require("../shared/runtime-config.js");
const { createPostgresReportingDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createOpenDeepResearchClient } = require("../ai/open-deep-research-client.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { signalWithTimeout } = require("../storage/jobs/job-abort.js");
const { createAuditEventAppender } = require("../shared/audit-event-appender.js");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function runFinancingTrendReport({
  args: suppliedArgs = null,
  argv = [],
  rootDir = repoRoot,
  signal = null,
  write = writeStdout,
  createStore = ({ dataDir }) => createPostgresReportingDataAccess({
    appendAuditEvent: async () => {},
    entryContentStore: createEntryContentStore({ dataDir })
  }),
  createRunner = createMonthlyFinancingReportRunner
} = {}) {
  const args = suppliedArgs || parseArgs(argv);
  applyResearchOverrides(args);
  const store = createStore({ dataDir: path.resolve(rootDir, "data") });
  try {
    if (!store.isEnabled?.()) throw new Error("Postgres is not configured; DATABASE_URL is required.");
    const appendAuditEvent = createAuditEventAppender({
      recordAuditEvent: store.recordAuditEvent,
      isEnabled: store.isEnabled
    });
    const structuredJsonModelService = createStructuredJsonModelService({
      readRuntimeEnv: getRuntimeEnvValue,
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout
    });
    const openDeepResearchClient = createOpenDeepResearchClient({
      readRuntimeEnv: getRuntimeEnvValue,
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout
    });
    return await createRunner({
      rootDir,
      store,
      appendAuditEvent,
      structuredJsonModelService,
      openDeepResearchClient,
      getModelConfig,
      durableDeliveryEnabled: () => getRuntimeEnvValue("MONTHLY_FINANCING_DURABLE_DELIVERY_ENABLED")
    }).run(args, { signal, write });
  } finally {
    await store.close?.().catch(() => {});
  }
}

function applyResearchOverrides(args = {}) {
  if (args.openDeepResearchUrl || args["open-deep-research-url"]) {
    setRuntimeEnvValue("OPEN_DEEP_RESEARCH_API_URL", args.openDeepResearchUrl || args["open-deep-research-url"]);
  }
  if (args.assistantId || args["assistant-id"]) {
    setRuntimeEnvValue("OPEN_DEEP_RESEARCH_ASSISTANT_ID", args.assistantId || args["assistant-id"]);
  }
}

function isMainModule() {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});
  await runFinancingTrendReport({ argv: process.argv.slice(2) }).catch((error) => {
    writeStderr(error?.message || String(error));
    if (error?.checkpoint) writeStderr(`checkpoint=${error.checkpoint.nextStep || "unknown"}`);
    process.exitCode = 1;
  });
}
