#!/usr/bin/env node
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const { loadEnvFile, getRuntimeEnvObject } = require("../shared/runtime-config.js");
const { createPostgresReportingDataAccess } = require("../storage/data-access/postgres-runtime-data-access.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createWeeklyFinancingEmailSender } = require("../weekly-financing/email-sender.js");
const { createWeeklyFinancingService } = require("../weekly-financing/weekly-financing-service.js");
const { createEntryPdfService } = require("../report/entry-pdf-service.js");
const { createEntryPdfBundleReader } = require("../report/entry-pdf-bundle-reader.js");

await loadEnvFile(path.join(repoRoot, ".env"));

const args = parseArgs(process.argv.slice(2));
const dataDir = path.resolve(repoRoot, "data");
const outputDir = String(args.dir || args.outputDir || args["output-dir"] || "").trim();
const id = String(args.id || "").trim();
const entryId = String(args.entryId || args["entry-id"] || "").trim();
const test = Boolean(args.test || args["send-test"]);

if (!outputDir && !id) {
  writeStderr("Usage: node scripts/send-weekly-financing-email.mjs --dir=data/weekly-financing/<digest-dir>");
  process.exit(1);
}

const postgresWikiStore = createPostgresReportingDataAccess({
  appendAuditEvent: async () => {},
  entryContentStore: createEntryContentStore({ dataDir })
});
const service = createWeeklyFinancingService({
  emailSender: createWeeklyFinancingEmailSender({ env: getRuntimeEnvObject() }),
  rootDir: repoRoot,
  postgresWikiStore,
  entryPdfRenderer: createEntryPdfRenderer(postgresWikiStore),
  appendAuditEvent: async () => {}
});

try {
  const result = await service.sendExistingDigestEmail({ id, outputDir, entryId, test });
  if (!result?.ok) {
    writeStderr(result?.error || "Weekly financing email failed");
    process.exit(1);
  }
  writeStdout(`email=${result.email?.status || "unknown"}`);
  writeStdout(`recipients=${(result.email?.recipients || []).length}`);
} finally {
  await postgresWikiStore.close?.().catch(() => {});
}

function parseArgs(argv = []) {
  const result = {};
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const body = arg.slice(2);
    const index = body.indexOf("=");
    if (index === -1) {
      result[toCamel(body)] = true;
      result[body] = true;
    } else {
      const key = body.slice(0, index);
      const value = body.slice(index + 1);
      result[toCamel(key)] = value;
      result[key] = value;
    }
  }
  return result;
}

function toCamel(value = "") {
  return String(value || "").replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function createEntryPdfRenderer(store) {
  const entryPdfBundleReader = createEntryPdfBundleReader({ postgresWikiStore: store });
  const service = createEntryPdfService({
    readEntryPdfBundle: entryPdfBundleReader.readEntryPdfBundle
  });
  return async (targetEntryId) => {
    const result = await service.renderEntryPdf(targetEntryId);
    if (!result.ok) throw new Error(result.error || "Entry PDF 生成失败");
    return result.buffer;
  };
}
