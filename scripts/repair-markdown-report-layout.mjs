#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createServerPaths } = require("../server/server-paths.js");
const { createEntryContentStore } = require("../entry/entry-content-store.js");
const {
  createPostgresReportRepairRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  inspectMarkdownMath,
  normalizeReportForRepair
} = require("../shared/markdown-report-normalization-service.js");
const { resolveReportQualityProfile } = require("../report/report-quality-policy.js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function parseArgs(argv = []) {
  const options = {
    apply: false,
    json: false,
    entryId: "",
    limit: 0,
    profile: "layout_repair"
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index] || "");
    if (arg === "--apply") options.apply = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--entry-id") options.entryId = String(argv[++index] || "").trim();
    else if (arg.startsWith("--entry-id=")) options.entryId = arg.slice("--entry-id=".length).trim();
    else if (arg === "--limit") options.limit = normalizeLimit(argv[++index]);
    else if (arg.startsWith("--limit=")) options.limit = normalizeLimit(arg.slice("--limit=".length));
    else if (arg === "--profile") options.profile = normalizeProfile(argv[++index]);
    else if (arg.startsWith("--profile=")) options.profile = normalizeProfile(arg.slice("--profile=".length));
    else if (arg === "--help" || arg === "-h") options.help = true;
  }
  return options;
}

export async function findMarkdownReportLayoutRepairs({
  store,
  entries = null,
  entryId = "",
  limit = 0,
  profile = "layout_repair",
  now = () => new Date().toISOString()
} = {}) {
  const candidates = entries || await readMarkdownReportCandidates(store, { entryId, limit });
  const repairs = [];
  const checked = [];
  const warnings = [];
  for (const candidate of candidates) {
    const entry = candidate?.companyIntro !== undefined
      ? candidate
      : await store.readEntryById(candidate.id || candidate.entryId || "");
    if (!isMarkdownReportEntry(entry)) continue;
    checked.push(entry.id);
    const original = String(entry.companyIntro || "");
    const normalized = normalizeReportForRepair(original).trim();
    const inspection = inspectMarkdownMath(normalized);
    if (!inspection.ok) {
      warnings.push({
        id: entry.id,
        title: entry.title || "",
        code: "markdown_math_scan_failed",
        issues: inspection.issues
      });
    }
    if (normalized === original.trim()) continue;
    repairs.push({
      entry,
      nextEntry: buildRepairedEntry(entry, normalized, { now, profile }),
      beforeLength: original.length,
      afterLength: normalized.length,
      beforePreview: original.slice(0, 180),
      afterPreview: normalized.slice(0, 180)
    });
  }
  return { checked: checked.length, repairs, warnings };
}

export async function runMarkdownReportLayoutRepair({
  store,
  apply = false,
  entryId = "",
  limit = 0,
  profile = "layout_repair",
  now = () => new Date().toISOString()
} = {}) {
  const normalizedProfile = normalizeProfile(profile);
  const { checked, repairs, warnings } = await findMarkdownReportLayoutRepairs({ store, entryId, limit, profile: normalizedProfile, now });
  const applied = [];
  const failed = [];
  if (apply) {
    for (const repair of repairs) {
      try {
        const result = await store.commitMarkdownReportLayoutRepair({
          entry: repair.entry,
          nextEntry: repair.nextEntry
        });
        if (!result?.ok) {
          throw new Error(result?.error || result?.reason || "修复写入失败");
        }
        applied.push(repair.entry.id);
      } catch (error) {
        failed.push({
          id: repair.entry.id,
          title: repair.entry.title || "",
          error: error?.message || String(error || "")
        });
      }
    }
  }
  return {
    ok: true,
    apply,
    profile: normalizedProfile,
    checked,
    changed: repairs.length,
    applied: applied.length,
    failed: failed.length,
    warningCount: warnings.length,
    warnings,
    failures: failed,
    entries: repairs.map((repair) => ({
      id: repair.entry.id,
      title: repair.entry.title || "",
      type: repair.entry.type || "",
      beforeLength: repair.beforeLength,
      afterLength: repair.afterLength
    }))
  };
}

async function readMarkdownReportCandidates(store, { entryId = "", limit = 0 } = {}) {
  if (!store?.listMarkdownReportLayoutRepairCandidates) {
    throw new Error("Markdown report repair candidate reader is required");
  }
  return store.listMarkdownReportLayoutRepairCandidates({ entryId, limit });
}

function buildRepairedEntry(entry, normalized, { now, profile = "layout_repair" } = {}) {
  const timestamp = now();
  const versions = Array.isArray(entry.versions) ? entry.versions.slice() : [];
  versions.unshift({
    at: timestamp,
    by: "系统修复",
    reason: "规范化 Markdown 报告公式和参考来源布局"
  });
  return {
    ...entry,
    data: {
      ...(entry.data || {}),
      reportQualityProfile: normalizeProfile(profile)
    },
    companyIntro: normalized,
    updatedAt: timestamp,
    versions
  };
}

function isMarkdownReportEntry(entry = {}) {
  if (!entry?.id) return false;
  const type = String(entry.type || "").trim();
  const renderMode = String(entry.renderMode || "").trim();
  return ["行业", "速递"].includes(type) && (!renderMode || renderMode === "markdown");
}

function normalizeLimit(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function normalizeProfile(value) {
  return resolveReportQualityProfile(value || "layout_repair").key;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    writeStdout([
      "Usage: node scripts/repair-markdown-report-layout.mjs [--apply] [--entry-id ID] [--limit N] [--json]",
      "",
      "Default mode is dry-run. Use --apply to persist deterministic Markdown report layout repairs.",
      "Use --profile layout_repair|legacy_hydration to choose the write quality profile."
    ].join("\n"));
    return;
  }
  const rootDir = path.resolve(__dirname, "..");
  const paths = createServerPaths(rootDir, process.env);
  await loadEnvFile(paths.envFile);
  const entryContentStore = createEntryContentStore({ dataDir: paths.dataDir });
  const { store } = createPostgresReportRepairRuntimeStorage({
    appendAuditEvent: async () => {},
    entryContentStore
  });
  try {
    const result = await runMarkdownReportLayoutRepair({ store, ...options });
    if (options.json) writeStdout(JSON.stringify(result, null, 2));
    else writeStdout(formatSummary(result));
  } finally {
    await store.close?.();
  }
}

function formatSummary(result = {}) {
  const lines = [
    `checked=${result.checked || 0}`,
    `changed=${result.changed || 0}`,
    `applied=${result.applied || 0}`,
    `failed=${result.failed || 0}`,
    `mode=${result.apply ? "apply" : "dry-run"}`,
    `profile=${result.profile || "layout_repair"}`,
    `warnings=${result.warningCount || 0}`
  ];
  for (const entry of result.entries || []) {
    lines.push(`- ${entry.id} ${entry.title} ${entry.beforeLength}->${entry.afterLength}`);
  }
  for (const failure of result.failures || []) {
    lines.push(`! ${failure.id} ${failure.title}: ${failure.error}`);
  }
  return lines.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    writeStderr(error?.message || String(error || ""));
    process.exit(1);
  });
}
