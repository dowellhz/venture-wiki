#!/usr/bin/env node

import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import { shouldIncludeBackfill } from "./weekly-financing-digest-helpers.mjs";

const { writeStdout, writeStderr } = cliOutput;
const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { parseFlagArgs } = require("../shared/cli-args.js");
const { getRuntimeEnvValue, getModelConfig, loadEnvFile, getRuntimeEnvObject } = require("../shared/runtime-config.js");
const { createPostgresReportingDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createNodeFileStorage } = require("../shared/node-file-storage.js");
const { createAuditEventAppender } = require("../shared/audit-event-appender.js");
const { signalWithTimeout } = require("../storage/jobs/job-abort.js");
const { createStructuredJsonModelService } = require("../ai/structured-json-model-service.js");
const { createModelTextGenerationService } = require("../ai/model-text-generation-service.js");
const { createOpenDeepResearchClient } = require("../ai/open-deep-research-client.js");
const { createWeeklyFinancingEmailSender } = require("../weekly-financing/email-sender.js");
const { createWeeklyFinancingService } = require("../weekly-financing/weekly-financing-service.js");

export async function runWeeklyFinancingDigest({
  args: suppliedArgs = null,
  argv = [],
  rootDir = repoRoot,
  signal = null,
  write = writeStdout
} = {}) {
  const args = suppliedArgs || parseFlagArgs(argv);
  const storage = createNodeFileStorage();
  const store = createPostgresReportingDataAccess({
    appendAuditEvent: async () => {},
    entryContentStore: createEntryContentStore({ dataDir: path.resolve(rootDir, "data") })
  });
  try {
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
    const service = createWeeklyFinancingService({
      emailSender: createWeeklyFinancingEmailSender({ env: getRuntimeEnvObject() }),
      storage,
      rootDir,
      dataDir: path.join(rootDir, "data", "weekly-financing"),
      postgresWikiStore: store,
      readState: () => storage.readJson(path.join(rootDir, "data", "state.json"), {}),
      openDeepResearchClient: createOpenDeepResearchClient({
        readRuntimeEnv: getRuntimeEnvValue,
        getModelConfig,
        appendAuditEvent,
        signalWithTimeout
      }),
      structuredJsonModelService,
      modelTextGenerationService: createModelTextGenerationService({
        getModelConfig,
        appendAuditEvent,
        signalWithTimeout,
        fetchImpl: globalThis.fetch.bind(globalThis)
      }),
      appendAuditEvent
    });
    const options = { ...args, includeBackfill: shouldIncludeBackfill(args), context: { signal } };
    const result = args.runResearch
      ? await service.runResearchForDigest(options)
      : await service.generateDigest(options);
    if (result?.ok === false) throw retainedError(result.error || "Weekly financing digest failed", result);
    write(`Weekly financing digest generated: ${result.outputDir}`);
    write(`window=${result.digest?.from || ""}..${result.digest?.to || ""} events=${result.events || 0} cn=${result.cnEvents || 0} overseas=${result.overseasEvents || 0}`);
    write(`email=${result.paths?.emailMarkdown || ""}`);
    write(`researchPrompt=${result.paths?.researchPrompt || ""}`);
    if (result.researchResult) {
      write(result.researchResult.ok
        ? `research=ok thread=${result.researchResult.threadId || ""}`
        : `research=skipped_or_failed ${result.researchResult.error || ""}`);
    }
    if (result.emailResult) {
      write(result.emailResult.ok
        ? `email=sent recipients=${(result.emailResult.recipients || []).length}`
        : `email=skipped_or_failed ${result.emailResult.error || ""}`);
    }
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
  await runWeeklyFinancingDigest({ argv: process.argv.slice(2) }).catch((error) => {
    writeStderr(error?.message || String(error));
    process.exitCode = 1;
  });
}
