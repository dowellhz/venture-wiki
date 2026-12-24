#!/usr/bin/env node

import { withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
import { evaluateCompanyDetailDomSnapshot } from "./smoke-company-detail-sections.mjs";
import { captureCompanyDetailJourneySnapshot, loginThroughUi, runCompanyJourney } from "./smoke-browser-company-journey-helpers.mjs";

const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  const journey = normalizeJourney(args.journey || env.WIKI_SMOKE_BROWSER_COMPANY_JOURNEY || "auto");
  const explicitEntry = args.entry || env.WIKI_SMOKE_BROWSER_COMPANY_ENTRY_ID || env.WIKI_SMOKE_ENTRY_ID || "";
  const minFinancialTables = parseNonNegativeInt(
    args["min-financial-tables"] || env.WIKI_SMOKE_BROWSER_COMPANY_MIN_FINANCIAL_TABLES,
    journey === "directory" ? 0 : 1
  );
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 20000),
    journey,
    entryId: String(explicitEntry || "").trim(),
    entryIdExplicit: Boolean(explicitEntry),
    candidateLimit: parsePositiveInt(args.limit || env.WIKI_SMOKE_BROWSER_COMPANY_CANDIDATE_LIMIT, 25),
    minFinancialTables,
    allowSearchFallback: journey === "auto" && String(args["allow-search-fallback"] || env.WIKI_SMOKE_BROWSER_COMPANY_ALLOW_SEARCH_FALLBACK || "1") === "1",
    expectedClickedVia: expectedClickedViaForJourney(journey),
    requireCompanyDirectory: journey !== "global-search",
    expectedSections: journey === "directory" ? ["公司简介"] : undefined
  };
}

export async function runBrowserCompanyJourneySmoke(options = {}) {
  return withBrowserPage(options, async (page) => {
    await loginThroughUi(page, options);
    const { entry, navigation } = await runCompanyJourney(page, options);
    const snapshot = await captureCompanyDetailJourneySnapshot(page, navigation);
    const result = evaluateBrowserCompanyJourneySnapshot(snapshot, entry, options);
    return { ...result, entry, navigation };
  }, { viewport: { width: 1366, height: 900 } });
}

export function evaluateBrowserCompanyJourneySnapshot(snapshot = {}, entry = {}, options = {}) {
  const detailCheck = evaluateCompanyDetailDomSnapshot({
    detailFound: snapshot.detailFound,
    headings: snapshot.headings || [],
    leadText: snapshot.leadText || "",
    pageText: snapshot.pageText || "",
    loading: snapshot.loading,
    backendDisconnected: snapshot.backendDisconnected
  }, entry, options);
  const minFinancialTables = Number.isFinite(options.minFinancialTables) ? options.minFinancialTables : 1;
  const failures = [...detailCheck.failures];

  if (!snapshot.loginCompleted) failures.push("login flow did not complete");
  if (options.requireCompanyDirectory !== false && !snapshot.companyDirectoryVisited) failures.push("company directory was not visited");
  if (!snapshot.clickedEntryId) failures.push("no company row or search result was clicked");
  if (entry?.id && snapshot.clickedEntryId && snapshot.clickedEntryId !== entry.id) {
    failures.push(`clicked unexpected entry: ${snapshot.clickedEntryId}`);
  }
  if (options.expectedClickedVia && snapshot.clickedVia !== options.expectedClickedVia) {
    failures.push(`expected ${options.expectedClickedVia} click, got ${snapshot.clickedVia || "none"}`);
  }
  if (entry?.title && !String(snapshot.pageText || "").includes(entry.title)) {
    failures.push(`detail title missing after click: ${entry.title}`);
  }
  if ((snapshot.financialTableCount || 0) < minFinancialTables) {
    failures.push(`financial table count ${snapshot.financialTableCount || 0} below ${minFinancialTables}`);
  }

  return {
    ok: failures.length === 0,
    failures,
    detail: detailCheck,
    snapshot: {
      ...snapshot,
      pageText: String(snapshot.pageText || "").slice(0, 500)
    }
  };
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  const result = await runBrowserCompanyJourneySmoke(options);
  writeJson({
    ok: result.ok,
    baseUrl: options.baseUrl,
    sample: summarizeBrowserCompanyJourney(result),
    failureDetails: result.ok ? [] : result
  });
  if (!result.ok) {
    await writeFailureArtifacts(result);
    process.exitCode = 1;
  }
}

function summarizeBrowserCompanyJourney(result = {}) {
  const snapshot = result.snapshot || {};
  return {
    id: result.entry?.id || "",
    title: result.entry?.title || "",
    ok: Boolean(result.ok),
    clickedVia: snapshot.clickedVia || "",
    usedSearchFallback: Boolean(snapshot.usedSearchFallback),
    href: snapshot.href || "",
    headings: snapshot.headings || [],
    financialTableCount: snapshot.financialTableCount || 0,
    failures: result.failures || []
  };
}

async function writeFailureArtifacts(result) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "browser-company-journey-smoke-failure.json"), JSON.stringify(result, null, 2));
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

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function normalizeJourney(value = "auto") {
  const journey = String(value || "auto").trim().toLowerCase();
  if (["auto", "directory", "global-search"].includes(journey)) return journey;
  throw new Error(`invalid browser company journey: ${value}`);
}

function expectedClickedViaForJourney(journey) {
  if (journey === "directory") return "company-list";
  if (journey === "global-search") return "global-search";
  return "";
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
