import { loginRequest, withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const DEFAULT_TYPES = ["公司", "人物", "行业", "速递", "公司"];
const { writeJson, writeStderr } = cliOutput;

async function main() {
  const options = readOptions(process.argv.slice(2), process.env);
  const samples = [];
  await withBrowserPage(options, async (page, context) => {
    await loginIfConfigured(context, options);
    await page.goto(`${options.baseUrl}/?view=wiki&type=${encodeURIComponent("人物")}&smoke=wiki-directory-tabs`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.wikiDirectoryType === "人物" && document.querySelector(".filter-chip[data-type='人物']"), null, { timeout: options.timeoutMs });
    await page.waitForFunction(() => !document.body.textContent.includes("后端未连接"), null, { timeout: options.timeoutMs }).catch(() => {});

    const visitedTypes = new Set();
    for (let clickIndex = 0; clickIndex < options.types.length; clickIndex += 1) {
      const type = options.types[clickIndex];
      const revisiting = visitedTypes.has(type);
      await clickTypeChip(page, type);
      const clickSamples = [];
      for (const delayMs of options.sampleDelays) {
        const sample = await sampleAfter(page, type, delayMs, { revisiting, clickIndex });
        clickSamples.push(sample);
        samples.push(sample);
      }
      const readinessSamples = await collectPersonReadinessSamples(page, type, {
        revisiting,
        clickIndex,
        initialWaitMs: options.sampleDelays.reduce((total, delayMs) => total + delayMs, 0),
        timeoutMs: options.personReadinessTimeoutMs,
        pollIntervalMs: options.personReadinessPollIntervalMs,
        samples: clickSamples
      });
      samples.push(...readinessSamples);
      visitedTypes.add(type);
    }
    markLoadingRegressions(samples);
    markPersonReadiness(samples);

    const failures = samples.filter((sample) => !sample.ok);
    writeJson({ ok: failures.length === 0, baseUrl: options.baseUrl, samples, failures });
    if (failures.length) {
      await writeFailureArtifacts(page, samples);
      process.exitCode = 1;
    }
  }, { viewport: { width: 1366, height: 900 } });
}

async function clickTypeChip(page, type) {
  const chips = page.locator(`.filter-chip[data-type="${type}"]`);
  const visibleChips = chips.filter({ visible: true });
  if (await visibleChips.count()) {
    await visibleChips.first().click();
    return;
  }
  await chips.first().dispatchEvent("click");
}

async function loginIfConfigured(context, options) {
  if (!options.username || !options.password) return;
  await loginRequest(context.request, options);
}

async function sampleAfter(page, clickedType, delayMs, options = {}) {
  await page.waitForTimeout(delayMs);
  const snapshot = await page.evaluate(({ clickedType, delayMs, revisiting, clickIndex }) => {
    const activeCandidates = Array.from(document.querySelectorAll(".filter-chip.active"));
    const active = activeCandidates.find((node) => node.dataset?.type === clickedType)
      || activeCandidates.find((node) => node.offsetParent !== null)
      || activeCandidates[0];
    const detailNode = document.querySelector("#entryDetail") || document.querySelector("main") || document.body;
    const detailText = detailNode.textContent.replace(/\s+/g, " ").trim();
    const detailHasClickedType = detailText.includes(`知识目录/${clickedType}`)
      || (clickedType === "公司" && detailText.includes("正在加载公司列表"));
    const companyListLoading = clickedType === "公司"
      && (detailText.includes("正在加载公司列表") || detailText.includes("正在加载公司条目"));
    const backendDisconnected = document.body.textContent.includes("后端未连接");
    const personRows = clickedType === "人物"
      ? document.querySelectorAll('[aria-label="人物列表"] .company-list-row').length
      : 0;
    const personTotalMatch = clickedType === "人物" ? detailText.match(/共\s*(\d+)\s*个人物(?:条目)?/) : null;
    const personTotal = personTotalMatch ? Number.parseInt(personTotalMatch[1], 10) || 0 : 0;
    const personLoading = clickedType === "人物" && detailText.includes("正在加载人物");
    return {
      clickedType,
      clickIndex,
      delayMs,
      revisiting,
      href: location.href,
      stateType: window.wikiDirectoryType || "",
      activeType: active?.dataset?.type || "",
      activeText: active?.textContent?.replace(/\s+/g, " ").trim() || "",
      detailStartsWith: detailText.slice(0, 180),
      detailHasClickedType,
      companyListLoading,
      personRows,
      personTotal,
      personSummaryPresent: Boolean(personTotalMatch),
      personListPresent: clickedType === "人物" && Boolean(document.querySelector('[aria-label="人物列表"]')),
      personLoading,
      backendDisconnected
    };
  }, { clickedType, delayMs, revisiting: Boolean(options.revisiting), clickIndex: Number(options.clickIndex || 0) });
  return evaluateDirectorySample(snapshot);
}

export function evaluateDirectorySample(snapshot = {}) {
  const isPerson = snapshot.clickedType === "人物";
  const personReady = !isPerson || (
    !snapshot.personLoading
    && snapshot.personSummaryPresent
    && (snapshot.personTotal === 0 || (snapshot.personListPresent && snapshot.personRows > 0))
  );
  const sample = { ...snapshot, personReady };
  return {
    ...sample,
    ok: sample.stateType === sample.clickedType
      && sample.activeType === sample.clickedType
      && sample.detailHasClickedType
      && !(sample.revisiting && sample.companyListLoading)
      && (sample.personReady || sample.personLoading)
      && !sample.backendDisconnected
  };
}

export async function collectPersonReadinessSamples(page, clickedType, options = {}, deps = {}) {
  if (clickedType !== "人物" || options.samples?.some((sample) => sample.personReady)) return [];
  const collectSample = deps.sampleAfter || sampleAfter;
  const timeoutMs = Math.max(0, Number(options.timeoutMs) || 0);
  const pollIntervalMs = Math.max(1, Number(options.pollIntervalMs) || 500);
  let remainingMs = Math.max(0, timeoutMs - Math.max(0, Number(options.initialWaitMs) || 0));
  const samples = [];

  while (remainingMs > 0) {
    const delayMs = Math.min(pollIntervalMs, remainingMs);
    const sample = await collectSample(page, clickedType, delayMs, options);
    sample.readinessProbe = true;
    samples.push(sample);
    if (sample.personReady || sample.backendDisconnected) break;
    remainingMs -= delayMs;
  }
  return samples;
}

export function markPersonReadiness(samples) {
  const samplesByClick = new Map();
  for (const sample of samples) {
    if (sample.clickedType !== "人物") continue;
    const group = samplesByClick.get(sample.clickIndex) || [];
    group.push(sample);
    samplesByClick.set(sample.clickIndex, group);
  }
  for (const group of samplesByClick.values()) {
    if (group.some((sample) => sample.personReady)) continue;
    const last = group.at(-1);
    if (last) {
      last.personReadinessTimeout = true;
      last.ok = false;
    }
  }
}

function markLoadingRegressions(samples) {
  const seenCompanyReadyByClick = new Map();
  for (const sample of samples) {
    if (sample.clickedType !== "公司") continue;
    const key = sample.clickIndex;
    const seenReady = seenCompanyReadyByClick.get(key) || false;
    if (seenReady && sample.companyListLoading) {
      sample.loadingRegression = true;
      sample.ok = false;
    }
    if (!sample.companyListLoading) seenCompanyReadyByClick.set(key, true);
  }
}

async function writeFailureArtifacts(page, samples) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "wiki-directory-tabs-smoke-failure.png"), fullPage: true });
  await fs.writeFile(path.join(dir, "wiki-directory-tabs-smoke-failure.json"), JSON.stringify(samples, null, 2));
}

export function readOptions(argv = [], env = {}) {
  const args = parseArgs(argv);
  const baseUrl = String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, "");
  return {
    baseUrl,
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: Number.parseInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 10) || 20000,
    personReadinessTimeoutMs: Number.parseInt(args["person-readiness-timeout"] || env.WIKI_SMOKE_PERSON_READINESS_TIMEOUT_MS, 10) || 10000,
    personReadinessPollIntervalMs: Number.parseInt(args["person-readiness-poll-interval"] || env.WIKI_SMOKE_PERSON_READINESS_POLL_INTERVAL_MS, 10) || 500,
    sampleDelays: String(args.delays || env.WIKI_SMOKE_SAMPLE_DELAYS || "100,250,500,1000")
      .split(",")
      .map((item) => Number.parseInt(item.trim(), 10))
      .filter((value) => Number.isFinite(value) && value >= 0),
    types: String(args.types || env.WIKI_SMOKE_TYPES || DEFAULT_TYPES.join(","))
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean)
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
