#!/usr/bin/env node
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { loadEnvFile } = require("../shared/runtime-config.js");
const {
  createPostgresReportingDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const { createEntryPdfService } = require("../report/entry-pdf-service.js");
const { createEntryPdfBundleReader } = require("../report/entry-pdf-bundle-reader.js");

const { writeJson, writeStderr } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  const variant = String(args.variant || env.WIKI_SMOKE_WEEKLY_VARIANT || "healthcare").trim();
  const from = String(args.from || env.WIKI_SMOKE_WEEKLY_FROM || "").trim();
  const to = String(args.to || env.WIKI_SMOKE_WEEKLY_TO || "").trim();
  return {
    variant,
    from,
    to,
    entryId: String(args.entry || args["entry-id"] || env.WIKI_SMOKE_WEEKLY_ENTRY_ID || buildWeeklyEntryId(variant, from, to)).trim(),
    outputDir: String(args.dir || args.outputDir || args["output-dir"] || env.WIKI_SMOKE_WEEKLY_OUTPUT_DIR || buildWeeklyOutputDir(variant, from, to)).trim(),
    minBodyChars: parsePositiveInt(args["min-body-chars"] || env.WIKI_SMOKE_WEEKLY_MIN_BODY_CHARS, 3000),
    minReportChars: parsePositiveInt(args["min-report-chars"] || env.WIKI_SMOKE_WEEKLY_MIN_REPORT_CHARS, 3000),
    minPdfBytes: parsePositiveInt(args["min-pdf-bytes"] || env.WIKI_SMOKE_WEEKLY_MIN_PDF_BYTES, 120000)
  };
}

export async function inspectWeeklyFinancingReportArtifacts(options = {}) {
  const dataDir = path.resolve(repoRoot, "data");
  const store = createPostgresReportingDataAccess({
    appendAuditEvent: async () => {},
    entryContentStore: createEntryContentStore({ dataDir })
  });
  try {
    const entry = options.entryId ? await store.readEntryById(options.entryId) : null;
    const outputDir = resolveOutputDir(options, entry);
    const report = outputDir ? await readText(path.join(outputDir, "research-report.md")) : "";
    const existingPdf = outputDir ? await readBuffer(path.join(outputDir, "weekly-financing-digest.pdf")) : null;
    const renderedPdf = entry?.id ? await renderEntryPdf(store, entry.id) : null;
    return evaluateWeeklyFinancingReportArtifacts({
      options,
      entry,
      outputDir,
      report,
      existingPdf,
      renderedPdf
    });
  } finally {
    await store.close?.().catch(() => {});
  }
}

export function evaluateWeeklyFinancingReportArtifacts({
  options = {},
  entry = null,
  outputDir = "",
  report = "",
  existingPdf = null,
  renderedPdf = null
} = {}) {
  const failures = [];
  const body = String(entry?.companyIntro || "");
  const preview = String(entry?.companyIntroPreview || "");
  const bodyChars = body.length;
  const reportChars = String(report || "").length;
  const existingPdfBytes = existingPdf?.length || 0;
  const renderedPdfBytes = renderedPdf?.buffer?.length || 0;

  if (!entry) failures.push(`weekly entry not found: ${options.entryId || "(missing)"}`);
  if (entry && entry.type !== "速递") failures.push(`weekly entry type is ${entry.type || "missing"}, expected 速递`);
  if (entry && entry.renderMode !== "markdown") failures.push(`weekly entry renderMode is ${entry.renderMode || "missing"}, expected markdown`);
  if (!outputDir) failures.push("weekly outputDir is missing");
  if (bodyChars < (options.minBodyChars || 3000)) failures.push(`entry body too short: ${bodyChars}`);
  if (preview && bodyChars <= preview.length + 500) failures.push("entry body looks like preview only");
  if (reportChars < (options.minReportChars || 3000)) failures.push(`research report too short: ${reportChars}`);
  if (existingPdfBytes < (options.minPdfBytes || 120000)) failures.push(`existing attachment pdf too small: ${existingPdfBytes}`);
  if (!renderedPdf?.ok) failures.push(`entry pdf render failed: ${renderedPdf?.error || "unknown"}`);
  if (renderedPdf?.ok && renderedPdfBytes < (options.minPdfBytes || 120000)) failures.push(`rendered entry pdf too small: ${renderedPdfBytes}`);

  return {
    ok: failures.length === 0,
    failures,
    entry: {
      id: entry?.id || options.entryId || "",
      title: entry?.title || "",
      type: entry?.type || "",
      renderMode: entry?.renderMode || "",
      bodyChars,
      previewChars: preview.length,
      bodyBytes: Number(entry?.companyIntroBytes || 0),
      outputDir: entry?.weeklyFinancing?.outputDir || ""
    },
    artifacts: {
      outputDir,
      reportChars,
      existingPdfBytes,
      renderedPdfBytes,
      renderedPdfFilename: renderedPdf?.filename || ""
    }
  };
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  const result = await inspectWeeklyFinancingReportArtifacts(options);
  writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

function resolveOutputDir(options = {}, entry = {}) {
  const explicit = String(options.outputDir || "").trim();
  const fromEntry = String(entry?.weeklyFinancing?.outputDir || "").trim();
  const value = explicit || fromEntry;
  return value ? path.resolve(repoRoot, value) : "";
}

async function renderEntryPdf(store, entryId) {
  const reader = createEntryPdfBundleReader({ postgresWikiStore: store });
  const service = createEntryPdfService({ readEntryPdfBundle: reader.readEntryPdfBundle });
  return service.renderEntryPdf(entryId);
}

async function readText(filePath) {
  if (!filePath) return "";
  return fs.readFile(filePath, "utf8").catch(() => "");
}

async function readBuffer(filePath) {
  if (!filePath) return null;
  return fs.readFile(filePath).catch(() => null);
}

function buildWeeklyEntryId(variant = "", from = "", to = "") {
  return variant && from && to ? `weekly_${variant}_financing_brief_${from}_${to}` : "";
}

function buildWeeklyOutputDir(variant = "", from = "", to = "") {
  return variant && from && to ? path.join("data", "weekly-financing", `${variant}_${from}_${to}`) : "";
}

function parseArgs(argv = []) {
  const args = {};
  for (const arg of argv) {
    if (!String(arg || "").startsWith("--")) continue;
    const body = String(arg).slice(2);
    const index = body.indexOf("=");
    if (index === -1) args[body] = "1";
    else args[body.slice(0, index)] = body.slice(index + 1);
  }
  return args;
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
