#!/usr/bin/env node
import { loginRequest, withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
const { writeJson, writeStderr } = cliOutput;
const DEFAULT_TYPES = ["行业", "速递"];
export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 60000),
    entryIds: splitList(args.entries || env.WIKI_REPORT_COMPLETENESS_ENTRY_IDS || env.WIKI_SMOKE_REPORT_ENTRY_IDS || ""),
    types: splitList(args.types || env.WIKI_REPORT_COMPLETENESS_TYPES || "").length
      ? splitList(args.types || env.WIKI_REPORT_COMPLETENESS_TYPES || "")
      : DEFAULT_TYPES,
    limitPerType: parsePositiveInt(args.limit || env.WIKI_REPORT_COMPLETENESS_LIMIT_PER_TYPE, 1),
    minMarkdownBytes: parsePositiveInt(args["min-markdown-bytes"] || env.WIKI_REPORT_COMPLETENESS_MIN_MARKDOWN_BYTES, 600),
    minRenderedChars: parsePositiveInt(args["min-rendered-chars"] || env.WIKI_REPORT_COMPLETENESS_MIN_RENDERED_CHARS, 300),
    minHeadings: parseNonNegativeInt(args["min-headings"] || env.WIKI_REPORT_COMPLETENESS_MIN_HEADINGS, 1),
    minParagraphs: parseNonNegativeInt(args["min-paragraphs"] || env.WIKI_REPORT_COMPLETENESS_MIN_PARAGRAPHS, 3),
    minByteRatio: parseRatio(args["min-byte-ratio"] || env.WIKI_REPORT_COMPLETENESS_MIN_BYTE_RATIO, 0.9)
  };
}
export async function pickReportCandidates(context, options = {}) {
  if (Array.isArray(options.entryIds) && options.entryIds.length) {
    return options.entryIds.map((id) => ({ id, type: "", source: "explicit" }));
  }
  const candidates = [];
  const seen = new Set();
  for (const type of options.types || DEFAULT_TYPES) {
    const params = new URLSearchParams({ type, page: "1", pageSize: String(options.limitPerType || 1) });
    const response = await context.request.get(`/api/wiki-directory/entries?${params.toString()}`);
    if (!response.ok()) continue;
    const payload = await response.json().catch(() => null);
    for (const entry of payload?.page?.entries || []) {
      const id = String(entry?.id || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      candidates.push({ id, type: entry?.type || type, title: entry?.title || "", source: "directory" });
    }
  }
  return candidates;
}
export async function inspectReportCompleteness(page, context, candidate, options = {}) {
  const detail = await readEntryDetail(context, candidate.id);
  const entry = detail.entry || {};
  const markdown = await readEntryMarkdown(context, candidate.id);
  const apiCheck = evaluateReportApiCompleteness(entry, markdown.text, options);
  const pageCheck = await inspectReportPage(page, entry, markdown.text, options);
  return {
    id: candidate.id,
    title: entry.title || candidate.title || "",
    type: entry.type || candidate.type || "",
    ok: apiCheck.ok && pageCheck.ok,
    api: apiCheck,
    page: pageCheck
  };
}
export function evaluateReportApiCompleteness(entry = {}, markdown = "", options = {}) {
  const text = String(markdown || "").trim();
  const markdownBytes = Buffer.byteLength(text, "utf8");
  const companyIntroBytes = Number(entry.companyIntroBytes || 0);
  const previewBytes = Buffer.byteLength(String(entry.companyIntroPreview || ""), "utf8");
  const headings = (text.match(/^#{1,6}\s+\S/gm) || []).length;
  const paragraphs = text.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean).length;
  const failures = [];
  if (!["行业", "速递"].includes(entry.type)) failures.push(`unexpected type: ${entry.type || "missing"}`);
  if (String(entry.renderMode || "").trim() !== "markdown") failures.push("renderMode is not markdown");
  if (markdownBytes < (options.minMarkdownBytes || 600)) failures.push(`markdown too short: ${markdownBytes} bytes`);
  if (headings < (options.minHeadings ?? 1)) failures.push(`not enough headings: ${headings}`);
  if (paragraphs < (options.minParagraphs ?? 3)) failures.push(`not enough paragraphs: ${paragraphs}`);
  if (previewBytes && markdownBytes <= previewBytes + 80) failures.push("markdown looks like preview only");
  if (companyIntroBytes > 0 && markdownBytes < Math.floor(companyIntroBytes * (options.minByteRatio || 0.9))) {
    failures.push(`markdown bytes ${markdownBytes} below stored body bytes ${companyIntroBytes}`);
  }
  if (/正在加载|后端未连接|Markdown 正文不存在/.test(text)) failures.push("markdown contains loading or error text");
  return {
    ok: failures.length === 0,
    failures,
    markdownBytes,
    companyIntroBytes,
    previewBytes,
    headings,
    paragraphs,
    tailNeedle: selectTailNeedle(text)
  };
}
export function selectTailNeedle(markdown = "") {
  return selectTailNeedles(markdown)[0] || "";
}
export function selectTailNeedles(markdown = "") {
  const lines = String(markdown || "")
    .split(/\n+/)
    .map((line) => normalizeComparableText(line.replace(/^#{1,6}\s+/, "")))
    .filter((line) => line.length >= 18 && !/^[-*|:\s]+$/.test(line) && !/^https?:\/\//i.test(line));
  return lines
    .slice(-8)
    .reverse()
    .filter((line) => !/^[-*]\s*https?:\/\//i.test(line))
    .map((line) => line.slice(0, 120));
}
export function normalizeComparableText(value = "") {
  return String(value || "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
async function main() {
  const options = readOptions(process.argv.slice(2), process.env);
  const samples = [];
  await withBrowserPage(options, async (page, context) => {
    await loginIfConfigured(context, options);
    const candidates = await pickReportCandidates(context, options);
    if (!candidates.length) throw new Error("no report candidates found; set WIKI_REPORT_COMPLETENESS_ENTRY_IDS to smoke specific reports");
    for (const candidate of candidates) {
      samples.push(await inspectReportCompleteness(page, context, candidate, options));
    }
    const failures = samples.filter((sample) => !sample.ok);
    const result = {
      ok: failures.length === 0,
      baseUrl: options.baseUrl,
      samples: samples.map(summarizeSample),
      failures: failures.map(summarizeSample)
    };
    writeJson(result);
    if (failures.length) {
      await writeFailureArtifacts(page, { ...result, failureDetails: failures });
      process.exitCode = 1;
    }
  }, { viewport: { width: 1366, height: 900 } });
}
async function loginIfConfigured(context, options) {
  if (!options.username || !options.password) return;
  await loginRequest(context.request, options);
}
async function readEntryDetail(context, entryId) {
  const response = await context.request.get(`/api/entries/detail?entryId=${encodeURIComponent(entryId)}`);
  const payload = await response.json().catch(() => null);
  if (!response.ok() || !payload?.ok || !payload.entry) {
    throw new Error(`entry detail failed for ${entryId}: ${response.status()} ${JSON.stringify(payload || {})}`);
  }
  return payload;
}
async function readEntryMarkdown(context, entryId) {
  const response = await context.request.get(`/api/entries/markdown?entryId=${encodeURIComponent(entryId)}`);
  const text = await response.text();
  if (!response.ok()) throw new Error(`entry markdown failed for ${entryId}: ${response.status()} ${text.slice(0, 240)}`);
  return { text, bytes: Buffer.byteLength(text, "utf8") };
}
async function inspectReportPage(page, entry = {}, markdown = "", options = {}) {
  const type = entry.type || "行业";
  const path = `/?view=wiki&entry=${encodeURIComponent(entry.id)}&type=${encodeURIComponent(type)}&smoke=report-completeness`;
  await page.goto(`${options.baseUrl}${path}`, {
    waitUntil: "domcontentloaded",
    timeout: options.timeoutMs || 60000
  });
  await page.waitForFunction((title) => {
    const root = document.querySelector("#entryDetail") || document.body;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    return text.includes(title) && !/正在加载详情|正在读取条目/.test(text);
  }, entry.title || entry.id, { timeout: options.timeoutMs || 60000 });
  const tailNeedles = selectTailNeedles(markdown);
  const markdownTextLength = normalizeComparableText(markdown).length;
  const snapshot = await page.evaluate((needle) => {
    const root = document.querySelector("#entryDetail") || document.body;
    const lead = document.querySelector("#entry-company-intro") || root;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    const leadText = (lead?.textContent || "").replace(/\s+/g, " ").trim();
    const comparableText = normalizeComparableText(text);
    return {
      href: location.href,
      textLength: text.length,
      leadTextLength: leadText.length,
      comparableLeadTextLength: normalizeComparableText(leadText).length,
      hasTailNeedle: !needle.length || needle.some((item) => comparableText.includes(item)),
      loading: /正在加载详情|正在读取条目/.test(text),
      backendDisconnected: text.includes("后端未连接"),
      textSample: text.slice(0, 220),
      tailSample: text.slice(-220)
    };
    function normalizeComparableText(value = "") {
      return String(value || "")
        .replace(/\s+/g, " ")
        .trim();
    }
  }, tailNeedles);
  const failures = [];
  if (snapshot.leadTextLength < (options.minRenderedChars || 300)) failures.push(`rendered report too short: ${snapshot.leadTextLength} chars`);
  const renderedRatio = markdownTextLength > 0 ? snapshot.comparableLeadTextLength / markdownTextLength : 1;
  if (tailNeedles.length && !snapshot.hasTailNeedle && renderedRatio < 0.82) failures.push("rendered page is missing markdown tail text");
  if (snapshot.loading) failures.push("rendered page contains loading text");
  if (snapshot.backendDisconnected) failures.push("rendered page reports backend disconnected");
  return { ok: failures.length === 0, failures, tailNeedle: tailNeedles[0] || "", tailNeedles, markdownTextLength, renderedRatio, ...snapshot };
}
async function writeFailureArtifacts(page, result) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "report-completeness-smoke-failure.png"), fullPage: true });
  await fs.writeFile(path.join(dir, "report-completeness-smoke-failure.json"), JSON.stringify(result, null, 2));
}
function summarizeSample(sample = {}) {
  return {
    id: sample.id,
    title: sample.title,
    type: sample.type,
    ok: Boolean(sample.ok),
    apiFailures: sample.api?.failures || [],
    pageFailures: sample.page?.failures || [],
    markdownBytes: sample.api?.markdownBytes || 0,
    companyIntroBytes: sample.api?.companyIntroBytes || 0,
    renderedChars: sample.page?.leadTextLength || 0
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
function parseNonNegativeInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}
function parseRatio(value, fallback) {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1 ? parsed : fallback;
}
const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
