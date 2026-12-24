#!/usr/bin/env node

import { loginRequest, withBrowserPage } from "./smoke-playwright-harness.mjs";
import { promises as fsp } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
import {
  DEFAULT_CORE_SECTIONS,
  evaluateCompanyDetailApiSections,
  evaluateCompanyDetailDomSnapshot
} from "./smoke-company-detail-sections-checks.mjs";

const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const DEFAULT_COMPANY_ENTRY_ID = "entry_mqnizgbv_iqbod";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export {
  evaluateCompanyDetailApiSections,
  evaluateCompanyDetailDomSnapshot
} from "./smoke-company-detail-sections-checks.mjs";

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 20000),
    entryId: String(args.entry || env.WIKI_SMOKE_DETAIL_SECTIONS_ENTRY_ID || env.WIKI_SMOKE_ENTRY_ID || "").trim(),
    candidateLimit: parsePositiveInt(args.limit || env.WIKI_SMOKE_DETAIL_SECTIONS_CANDIDATE_LIMIT, 25),
    requireAll: String(args["require-all"] || env.WIKI_SMOKE_DETAIL_SECTIONS_REQUIRE_ALL || "0") === "1",
    expectedSections: splitList(args.sections || env.WIKI_SMOKE_DETAIL_SECTIONS || "").length
      ? splitList(args.sections || env.WIKI_SMOKE_DETAIL_SECTIONS || "")
      : DEFAULT_CORE_SECTIONS
  };
}

export async function pickCompanyDetailSectionsCandidate(context, options = {}) {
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
    const check = evaluateCompanyDetailApiSections(entry, options);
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

export async function inspectCompanyDetailSections(page, context, candidate, options = {}) {
  const detail = await readEntryDetail(context, candidate.id);
  const entry = detail.entry || {};
  const apiCheck = evaluateCompanyDetailApiSections(entry, options);
  const pageCheck = await inspectCompanyDetailPage(page, entry, options);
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
    const candidate = await resolveCompanyDetailSectionsCandidate(context, options);
    if (!candidate) throw new Error("no company detail section candidate found; set WIKI_SMOKE_DETAIL_SECTIONS_ENTRY_ID");
    const result = await inspectCompanyDetailSections(page, context, candidate, options);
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

async function resolveCompanyDetailSectionsCandidate(context, options = {}) {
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
  if (defaultDetail?.entry && evaluateCompanyDetailApiSections(defaultDetail.entry, options).ok) {
    return {
      id: defaultDetail.entry.id,
      title: defaultDetail.entry.title || "",
      type: defaultDetail.entry.type || "公司",
      source: "default"
    };
  }

  return pickCompanyDetailSectionsCandidate(context, options);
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

async function inspectCompanyDetailPage(page, entry = {}, options = {}) {
  const pagePath = `/?view=wiki&entry=${encodeURIComponent(entry.id)}&type=${encodeURIComponent("公司")}&smoke=company-detail-sections`;
  await page.goto(`${options.baseUrl}${pagePath}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction((title) => {
    const root = document.querySelector("#entryDetail") || document.body;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    return text.includes(title) && !/正在加载详情|正在读取条目/.test(text);
  }, entry.title || entry.id, { timeout: options.timeoutMs || 20000 });

  const snapshot = await page.evaluate(() => {
    const root = document.querySelector("#entryDetail");
    const lead = document.querySelector("#entry-company-intro");
    const rootText = (root?.textContent || "").replace(/\s+/g, " ").trim();
    return {
      href: location.href,
      detailFound: Boolean(root),
      headings: Array.from((root || document).querySelectorAll(".wiki-section h3"))
        .map((node) => node.textContent.replace(/\s+/g, " ").trim())
        .filter(Boolean),
      leadText: (lead?.textContent || "").replace(/\s+/g, " ").trim(),
      pageText: rootText,
      loading: /正在加载详情|正在读取条目/.test(rootText),
      backendDisconnected: rootText.includes("后端未连接")
    };
  });

  return evaluateCompanyDetailDomSnapshot(snapshot, entry, options);
}

async function writeFailureArtifacts(page, result) {
  const dir = path.join(process.cwd(), "tmp");
  await fsp.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "company-detail-sections-smoke-failure.png"), fullPage: true });
  await fsp.writeFile(path.join(dir, "company-detail-sections-smoke-failure.json"), JSON.stringify(result, null, 2));
}

function summarizeSample(sample = {}) {
  return {
    id: sample.id,
    title: sample.title,
    type: sample.type,
    ok: Boolean(sample.ok),
    apiFailures: sample.api?.failures || [],
    pageFailures: sample.page?.failures || [],
    missingSections: sample.api?.missingSections || [],
    emptySections: sample.api?.emptySections || [],
    renderedHeadings: sample.page?.headings || []
  };
}

function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[key] = "1";
    else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}

function splitList(value = "") {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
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
