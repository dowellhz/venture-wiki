#!/usr/bin/env node

import { loginRequest, withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
import {
  FINANCIAL_SECTION_TITLE,
  evaluateFinancialApiCompleteness,
  evaluateFinancialTableDomSnapshot
} from "./smoke-company-financial-tables-checks.mjs";

const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const DEFAULT_COMPANY_ENTRY_ID = "entry_mqnizgbv_iqbod";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export {
  evaluateFinancialApiCompleteness,
  evaluateFinancialTableDomSnapshot
} from "./smoke-company-financial-tables-checks.mjs";

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 20000),
    entryId: String(args.entry || env.WIKI_SMOKE_FINANCIAL_ENTRY_ID || env.WIKI_SMOKE_ENTRY_ID || "").trim(),
    minTables: parsePositiveInt(args["min-tables"] || env.WIKI_SMOKE_FINANCIAL_MIN_TABLES, 1),
    candidateLimit: parsePositiveInt(args.limit || env.WIKI_SMOKE_FINANCIAL_CANDIDATE_LIMIT, 25),
    expectedTitles: splitList(args["expect-title"] || env.WIKI_SMOKE_FINANCIAL_EXPECTED_TITLES || ""),
    expectedCells: splitExpectationList(args["expect-cell"] || env.WIKI_SMOKE_FINANCIAL_EXPECTED_CELLS || "")
  };
}

export async function pickFinancialSmokeCandidate(context, options = {}) {
  const limit = options.candidateLimit || 25;
  const params = new URLSearchParams({ type: "公司", page: "1", pageSize: String(limit) });
  const response = await context.request.get(`/api/wiki-directory/entries?${params.toString()}`);
  assertAuthorizedResponse(response, "wiki directory entries");
  if (!response.ok()) return null;
  const payload = await response.json().catch(() => null);
  for (const summary of payload?.page?.entries || []) {
    const id = String(summary?.id || "").trim();
    if (!id) continue;
    const detail = await readEntryDetailOrNull(context, id);
    const entry = detail?.entry || null;
    const check = evaluateFinancialApiCompleteness(entry, { ...options, minTables: 1 });
    if (check.ok) {
      return {
        id,
        title: entry.title || summary?.title || "",
        type: entry.type || "公司",
        source: "directory"
      };
    }
  }
  return null;
}

export async function inspectCompanyFinancialTables(page, context, candidate, options = {}) {
  const detail = await readEntryDetail(context, candidate.id);
  const entry = detail.entry || {};
  const apiCheck = evaluateFinancialApiCompleteness(entry, options);
  const pageCheck = await inspectFinancialTablePage(page, entry, options);
  return {
    id: entry.id || candidate.id,
    title: entry.title || candidate.title || "",
    type: entry.type || candidate.type || "",
    ok: apiCheck.ok && pageCheck.ok,
    api: apiCheck,
    page: pageCheck
  };
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  await withBrowserPage(options, async (page, context) => {
    await loginIfConfigured(context, options);
    const candidate = await resolveFinancialSmokeCandidate(context, options);
    if (!candidate) throw new Error("no company financial table candidate found; set WIKI_SMOKE_FINANCIAL_ENTRY_ID");
    const result = await inspectCompanyFinancialTables(page, context, candidate, options);
    writeJson({
      ok: result.ok,
      baseUrl: options.baseUrl,
      sample: summarizeSample(result),
      failureDetails: result.ok ? [] : result
    });
    if (!result.ok) {
      await writeFailureArtifacts(page, result);
      process.exitCode = 1;
    }
  }, { viewport: { width: 1366, height: 900 } });
}

async function resolveFinancialSmokeCandidate(context, options = {}) {
  if (options.entryId) {
    const detail = await readEntryDetail(context, options.entryId);
    return {
      id: detail.entry.id,
      title: detail.entry.title || "",
      type: detail.entry.type || "公司",
      source: "explicit"
    };
  }

  const defaultDetail = await readEntryDetailOrNull(context, DEFAULT_COMPANY_ENTRY_ID);
  if (defaultDetail?.entry && evaluateFinancialApiCompleteness(defaultDetail.entry, { ...options, minTables: 1 }).ok) {
    return {
      id: defaultDetail.entry.id,
      title: defaultDetail.entry.title || "",
      type: defaultDetail.entry.type || "公司",
      source: "default"
    };
  }

  return pickFinancialSmokeCandidate(context, options);
}

async function loginIfConfigured(context, options) {
  if (!options.username || !options.password) return;
  await loginRequest(context.request, options);
}

async function readEntryDetail(context, entryId) {
  const response = await context.request.get(`/api/entries/detail?entryId=${encodeURIComponent(entryId)}`);
  assertAuthorizedResponse(response, `entry detail ${entryId}`);
  const payload = await response.json().catch(() => null);
  if (!response.ok() || !payload?.ok || !payload.entry) {
    throw new Error(`entry detail failed for ${entryId}: ${response.status()} ${JSON.stringify(payload || {})}`);
  }
  return payload;
}

async function readEntryDetailOrNull(context, entryId) {
  try {
    return await readEntryDetail(context, entryId);
  } catch (error) {
    if (isAuthError(error)) throw error;
    return null;
  }
}

function assertAuthorizedResponse(response, label = "request") {
  const status = typeof response?.status === "function" ? response.status() : 0;
  if (status !== 401 && status !== 403) return;
  const error = new Error(`${label} requires authentication; set WIKI_SMOKE_PASSWORD or pass --password`);
  error.code = "SMOKE_AUTH_REQUIRED";
  throw error;
}

function isAuthError(error) {
  return error?.code === "SMOKE_AUTH_REQUIRED";
}

async function inspectFinancialTablePage(page, entry = {}, options = {}) {
  const pagePath = `/?view=wiki&entry=${encodeURIComponent(entry.id)}&type=${encodeURIComponent("公司")}&smoke=company-financial-tables`;
  await page.goto(`${options.baseUrl}${pagePath}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction((title) => {
    const root = document.querySelector("#entryDetail") || document.body;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    return text.includes(title) && text.includes("财务与经营数据") && !/正在加载详情|正在读取条目/.test(text);
  }, entry.title || entry.id, { timeout: options.timeoutMs || 20000 });

  const snapshot = await page.evaluate((sectionTitle) => {
    const sections = Array.from(document.querySelectorAll(".wiki-section"));
    const section = sections.find((node) => {
      const heading = node.querySelector("h3")?.textContent?.replace(/\s+/g, " ").trim() || "";
      return heading === sectionTitle;
    });
    if (!section) {
      return {
        href: location.href,
        sectionFound: false,
        tableCount: 0,
        titles: [],
        cellText: "",
        rawMarkdownTableText: false,
        malformedTables: []
      };
    }
    const tables = Array.from(section.querySelectorAll("table.markdown-table"));
    const malformedTables = tables.map((table, index) => {
      const rows = Array.from(table.querySelectorAll("tr")).map((row) => Array.from(row.children).length);
      const expected = rows.find((count) => count > 0) || 0;
      const malformed = expected > 0 && rows.some((count) => count > 0 && count !== expected);
      return malformed ? { index, counts: rows } : null;
    }).filter(Boolean);
    return {
      href: location.href,
      sectionFound: true,
      tableCount: tables.length,
      titles: Array.from(section.querySelectorAll(".markdown-table-title")).map((node) => node.textContent.replace(/\s+/g, " ").trim()).filter(Boolean),
      cellText: Array.from(section.querySelectorAll("th,td")).map((node) => node.textContent.replace(/\s+/g, " ").trim()).filter(Boolean).join(" "),
      rawMarkdownTableText: /\|\s*:?-{3,}:?\s*\|/.test(section.textContent || ""),
      malformedTables
    };
  }, FINANCIAL_SECTION_TITLE);

  return evaluateFinancialTableDomSnapshot(snapshot, options);
}

async function writeFailureArtifacts(page, result) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "company-financial-tables-smoke-failure.png"), fullPage: true });
  await fs.writeFile(path.join(dir, "company-financial-tables-smoke-failure.json"), JSON.stringify(result, null, 2));
}

function summarizeSample(sample = {}) {
  return {
    id: sample.id,
    title: sample.title,
    type: sample.type,
    ok: Boolean(sample.ok),
    apiFailures: sample.api?.failures || [],
    pageFailures: sample.page?.failures || [],
    sectionChars: sample.api?.sectionChars || 0,
    structuredTables: sample.api?.structuredTables || 0,
    parsedStructuredTables: sample.api?.parsedStructuredTables || 0,
    parsedStructuredRows: sample.api?.parsedStructuredRows || 0,
    renderedTables: sample.page?.tableCount || 0,
    tableTitles: sample.page?.titles || []
  };
}

function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    const value = !next || next.startsWith("--") ? "1" : next;
    if (args[key] === undefined) args[key] = value;
    else if (Array.isArray(args[key])) args[key].push(value);
    else args[key] = [args[key], value];
    if (next && !next.startsWith("--")) index += 1;
  }
  return args;
}

function splitList(value = "") {
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap((item) => String(item || "").split(",")).map((item) => item.trim()).filter(Boolean);
}

function splitExpectationList(value = "") {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "").split(/\n|;;/).map((item) => item.trim()).filter(Boolean);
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
