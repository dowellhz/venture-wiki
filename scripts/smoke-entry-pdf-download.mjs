#!/usr/bin/env node

import { loginRequest, withBrowserPage } from "./smoke-playwright-harness.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";

const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 30000),
    entryId: String(args.entry || env.WIKI_SMOKE_ENTRY_PDF_ENTRY_ID || env.WIKI_SMOKE_ENTRY_ID || "").trim(),
    candidateLimit: parsePositiveInt(args.limit || env.WIKI_SMOKE_ENTRY_PDF_CANDIDATE_LIMIT, 10),
    minPdfBytes: parsePositiveInt(args["min-pdf-bytes"] || env.WIKI_SMOKE_ENTRY_PDF_MIN_BYTES, 1024)
  };
}

export async function runEntryPdfDownloadSmoke(options = {}) {
  return withBrowserPage(options, async (page, context) => {
    await loginIfConfigured(context, options);
    const candidate = options.entryId
      ? { id: options.entryId, source: "explicit" }
      : await pickEntryPdfCandidate(context, options);
    if (!candidate?.id) return failResult(options, "no entry pdf candidate found");

    const pageCheck = await inspectEntryPdfButton(page, candidate, options);
    const pdfCheck = await inspectEntryPdfResponse(context, candidate, options);
    const result = evaluateEntryPdfSmoke({ candidate, pageCheck, pdfCheck });
    return {
      ...result,
      baseUrl: options.baseUrl,
      sample: {
        id: candidate.id,
        title: candidate.title || "",
        source: candidate.source || "",
        href: pageCheck.href || "",
        contentType: pdfCheck.contentType || "",
        pdfBytes: pdfCheck.bytes || 0
      }
    };
  }, { viewport: { width: 1366, height: 900 } });
}

export function evaluateEntryPdfSmoke({ candidate = {}, pageCheck = {}, pdfCheck = {} } = {}) {
  const failures = [];
  if (!candidate.id) failures.push("entry candidate id is missing");
  if (!pageCheck.detailFound) failures.push("entry detail root not found");
  if (!pageCheck.downloadButtonFound) failures.push("entry detail PDF download button missing");
  if (pageCheck.buttonEntryId && candidate.id && pageCheck.buttonEntryId !== candidate.id) {
    failures.push(`PDF button points to unexpected entry: ${pageCheck.buttonEntryId}`);
  }
  if (!pdfCheck.ok) failures.push(`entry PDF request failed: ${pdfCheck.status || "unknown"}`);
  if (!/^application\/pdf\b/i.test(pdfCheck.contentType || "")) failures.push(`entry PDF content type invalid: ${pdfCheck.contentType || "missing"}`);
  if (!pdfCheck.pdfMagic) failures.push("entry PDF response does not start with %PDF");
  if (pdfCheck.minBytes && (pdfCheck.bytes || 0) < pdfCheck.minBytes) {
    failures.push(`entry PDF response too small: ${pdfCheck.bytes || 0}`);
  }
  return {
    ok: failures.length === 0,
    failures,
    page: pageCheck,
    pdf: pdfCheck
  };
}

async function pickEntryPdfCandidate(context, options = {}) {
  const params = new URLSearchParams({ type: "公司", page: "1", pageSize: String(options.candidateLimit || 10) });
  const response = await context.request.get(`/api/wiki-directory/entries?${params.toString()}`);
  assertAuthorizedResponse(response, "wiki directory entries");
  if (!response.ok()) return null;
  const payload = await response.json().catch(() => null);
  const entry = (payload?.page?.entries || []).find((item) => String(item?.id || "").trim());
  return entry ? {
    id: String(entry.id).trim(),
    title: entry.title || "",
    type: entry.type || "公司",
    source: "directory"
  } : null;
}

async function inspectEntryPdfButton(page, candidate = {}, options = {}) {
  const pagePath = `/?view=wiki&entry=${encodeURIComponent(candidate.id)}&type=${encodeURIComponent(candidate.type || "公司")}&smoke=entry-pdf-download`;
  await page.goto(`${options.baseUrl}${pagePath}`, {
    waitUntil: "commit",
    timeout: options.timeoutMs
  });
  await page.waitForFunction((entryId) => {
    const root = document.querySelector("#entryDetail") || document.body;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    const urlEntry = new URL(location.href).searchParams.get("entry") || "";
    return urlEntry === entryId && text.length > 0 && !/正在加载详情|正在读取条目/.test(text);
  }, candidate.id, { timeout: options.timeoutMs });

  return page.evaluate((entryId) => {
    const root = document.querySelector("#entryDetail");
    const button = document.querySelector(`[data-download-entry-pdf="${CSS.escape(entryId)}"]`);
    return {
      href: location.href,
      detailFound: Boolean(root),
      downloadButtonFound: Boolean(button),
      buttonEntryId: button?.getAttribute("data-download-entry-pdf") || "",
      buttonText: (button?.textContent || "").replace(/\s+/g, " ").trim()
    };
  }, candidate.id);
}

async function inspectEntryPdfResponse(context, candidate = {}, options = {}) {
  const response = await context.request.get(`/api/entries/pdf?entryId=${encodeURIComponent(candidate.id)}`);
  assertAuthorizedResponse(response, `entry pdf ${candidate.id}`);
  const buffer = await response.body().catch(() => Buffer.alloc(0));
  const contentType = response.headers()["content-type"] || "";
  return {
    ok: response.ok(),
    status: response.status(),
    contentType,
    bytes: buffer.length,
    minBytes: options.minPdfBytes || 1024,
    pdfMagic: buffer.subarray(0, 4).toString("utf8") === "%PDF"
  };
}

async function loginIfConfigured(context, options) {
  if (!options.username || !options.password) return;
  await loginRequest(context.request, options);
}

function assertAuthorizedResponse(response, label = "request") {
  const status = typeof response?.status === "function" ? response.status() : 0;
  if (status !== 401 && status !== 403) return;
  const error = new Error(`${label} requires authentication; set WIKI_SMOKE_PASSWORD or pass --password`);
  error.code = "SMOKE_AUTH_REQUIRED";
  throw error;
}

function failResult(options = {}, reason = "") {
  return {
    ok: false,
    baseUrl: options.baseUrl || "",
    failures: [reason || "entry PDF smoke failed"],
    sample: {}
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

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  const result = await runEntryPdfDownloadSmoke(options);
  writeJson({
    ok: result.ok,
    baseUrl: options.baseUrl,
    sample: result.sample || {},
    failureDetails: result.ok ? [] : result
  });
  if (!result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
