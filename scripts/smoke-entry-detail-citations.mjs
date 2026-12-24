import { loginRequest, withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStderr } = cliOutput;
const PLACEHOLDER_SECTION_RE = /暂无可确认内容|暂无 US 公司条目|当前来源未找到(?:(?:与「[^」]+」相关的)|相关)?可确认信息/;

export async function runEntryDetailCitationsSmoke(options = {}) {
  return withBrowserPage(options, async (page, context) => {
    await loginIfConfigured(context, options);
    const paths = await resolveSmokePaths(context, options);
    const candidate = await openFirstCitationCandidate(page, paths, options);
    if (!candidate.ok) return { ok: false, baseUrl: options.baseUrl, path: "", attempts: candidate.attempts, reason: candidate.reason };
    const clickResult = await verifyEvidenceCitationClick(page);
    const placeholderResult = await verifyNoPlaceholderOnlySections(page);
    return {
      ok: clickResult.ok && placeholderResult.ok,
      baseUrl: options.baseUrl,
      path: candidate.path,
      attempts: candidate.attempts,
      click: clickResult,
      placeholder: placeholderResult
    };
  }, { viewport: { width: 1366, height: 900 } });
}

async function main() {
  const options = readOptions(process.argv.slice(2), process.env);
  const result = await runEntryDetailCitationsSmoke(options);
  writeJson(result);
  if (!result.ok) {
    await withBrowserPage(options, async (page, context) => {
      await loginIfConfigured(context, options);
      if (result.path) await page.goto(`${options.baseUrl}${result.path}`, { waitUntil: "domcontentloaded" });
      await writeFailureArtifacts(page, result);
    }, { viewport: { width: 1366, height: 900 } });
    process.exitCode = 1;
  }
}

export async function resolveSmokePaths(context, options = {}) {
  if (options.path) return [options.path];
  if (options.entryId) return [entryDetailSmokePath(options.entryId)];
  const entryIds = await pickCitationSmokeEntryIds(context, options);
  return entryIds.map(entryDetailSmokePath);
}

export async function pickCitationSmokeEntryIds(context, options = {}) {
  const limit = options.candidateLimit || 25;
  const params = new URLSearchParams({ type: "公司", page: "1", pageSize: String(limit) });
  const response = await context.request.get(`/api/wiki-directory/entries?${params.toString()}`);
  if (!response.ok()) return [];
  const payload = await response.json().catch(() => null);
  return (payload?.page?.entries || [])
    .map((entry) => String(entry?.id || "").trim())
    .filter(Boolean);
}

function entryDetailSmokePath(entryId) {
  return `/?view=wiki&entry=${encodeURIComponent(entryId)}&type=${encodeURIComponent("公司")}&smoke=entry-detail-citations`;
}

async function openFirstCitationCandidate(page, paths = [], options = {}) {
  const attempts = [];
  for (const path of paths) {
    await page.goto(`${options.baseUrl}${path}`, { waitUntil: "domcontentloaded" });
    const snapshot = await waitForCitationCandidateSnapshot(page, options);
    attempts.push({ path, ...snapshot });
    if (snapshot.citationLinkCount > 0) return { ok: true, path, attempts };
    if (options.entryId || options.path) break;
  }
  return {
    ok: false,
    attempts,
    reason: attempts.length
      ? "no entry detail candidate rendered evidence citation anchors"
      : "no entry detail citation candidates found"
  };
}

async function waitForCitationCandidateSnapshot(page, options = {}) {
  await page.waitForFunction(() => {
    const root = document.querySelector("#entryDetail") || document.body;
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    return text.length > 0 && !/正在加载详情|正在读取条目/.test(text);
  }, null, { timeout: options.timeoutMs }).catch(() => {});
  await page.waitForFunction(() => {
    const citationLink = document.querySelector("#entry-company-evidence .company-evidence-sources a[href^=\"#\"]");
    const deferredEvidence = document.querySelector('[data-deferred-entry-section="company-evidence"]');
    return Boolean(citationLink) || !deferredEvidence;
  }, null, { timeout: options.timeoutMs }).catch(() => {});
  return page.evaluate(() => {
    const root = document.querySelector("#entryDetail");
    const text = (root?.textContent || "").replace(/\s+/g, " ").trim();
    return {
      detailFound: Boolean(root),
      evidenceFound: Boolean(document.querySelector("#entry-company-evidence")),
      citationLinkCount: document.querySelectorAll("#entry-company-evidence .company-evidence-sources a[href^=\"#\"]").length,
      headingText: Array.from((root || document).querySelectorAll(".wiki-section h3"))
        .map((node) => node.textContent.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(", "),
      pageText: text.slice(0, 240)
    };
  });
}

async function loginIfConfigured(context, options) {
  if (!options.username || !options.password) return;
  await loginRequest(context.request, options);
}

async function verifyEvidenceCitationClick(page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const before = await page.evaluate(() => ({ href: location.href, scrollY: window.scrollY }));
  const evidenceSection = page.locator("#entry-company-evidence");
  if (!await evidenceSection.evaluate((node) => Boolean(node.open))) {
    await evidenceSection.locator("summary").click();
  }
  const citationLink = evidenceSection.locator(".company-evidence-sources a[href^=\"#\"]").first();
  await citationLink.waitFor({ state: "visible" });
  const targetId = await citationLink.getAttribute("href");
  const targetSelector = cssIdSelector(String(targetId || "").replace(/^#/, ""));
  const targetExists = targetSelector ? await page.locator(targetSelector).count() : 0;
  if (!targetExists) {
    return { ok: false, reason: "target source row missing", targetId };
  }
  await citationLink.click();
  await page.waitForTimeout(350);
  const after = await page.evaluate((selector) => {
    const target = document.querySelector(selector);
    const rect = target?.getBoundingClientRect();
    return {
      href: location.href,
      scrollY: window.scrollY,
      targetTop: rect ? Math.round(rect.top) : null,
      highlighted: Boolean(target?.classList?.contains("source-row-highlight"))
    };
  }, targetSelector);
  return {
    ok: after.highlighted || (Number.isFinite(after.targetTop) && after.targetTop >= -20 && after.targetTop <= 180),
    targetId,
    before,
    after
  };
}

async function verifyNoPlaceholderOnlySections(page) {
  return page.evaluate((patternSource) => {
    const pattern = new RegExp(`^(?:${patternSource})(?:[。.\\s]*)$`);
    const badSections = Array.from(document.querySelectorAll(".wiki-section"))
      .filter((section) => section.id !== "entry-company-evidence")
      .map((section) => section.textContent.replace(/\s+/g, " ").trim())
      .filter((text) => pattern.test(text));
    return {
      ok: badSections.length === 0,
      badSections: badSections.map((text) => text.slice(0, 180))
    };
  }, PLACEHOLDER_SECTION_RE.source);
}

async function writeFailureArtifacts(page, result) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "entry-detail-citations-smoke-failure.png"), fullPage: true });
  await fs.writeFile(path.join(dir, "entry-detail-citations-smoke-failure.json"), JSON.stringify(result, null, 2));
}

function cssIdSelector(id) {
  if (!id) return "";
  if (globalThis.CSS?.escape) return `#${CSS.escape(id)}`;
  return `#${id.replace(/[^a-zA-Z0-9_-]/g, "\\$&")}`;
}

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  const entryId = String(args.entry || env.WIKI_SMOKE_ENTRY_ID || "").trim();
  const explicitPath = String(args.path || env.WIKI_SMOKE_ENTRY_PATH || "").trim();
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    path: explicitPath,
    entryId,
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: Number.parseInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 10) || 20000,
    candidateLimit: Number.parseInt(args.limit || env.WIKI_SMOKE_ENTRY_DETAIL_CITATIONS_CANDIDATE_LIMIT, 10) || 25
  };
}

function parseArgs(argv) {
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

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
