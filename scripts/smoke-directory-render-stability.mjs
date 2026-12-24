import { loginRequest, withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStderr } = cliOutput;
const DEFAULT_SCENARIOS = [
  { name: "wiki-company-list", path: "/?view=wiki&type=公司&layout=list&smoke=directory-stability", expected: "公司列表", rootSelector: "#entryDetail" },
  { name: "wiki-company-ai", path: `/?view=wiki&type=公司&level1=${encodeURIComponent("AI 与智能化")}&smoke=directory-stability`, expected: "公司列表", rootSelector: "#entryDetail" },
  { name: "wiki-weekly", path: "/?view=wiki&type=速递&smoke=directory-stability", expected: "速递", rootSelector: "#entryDetail" },
  { name: "us-company-list", path: "/?view=us&smoke=directory-stability", expected: "US", rootSelector: "#usCompanyDirectoryView" }
];

async function main() {
  const options = readOptions(process.argv.slice(2), process.env);
  const samples = [];
  await withBrowserPage(options, async (page, context) => {
    await loginIfConfigured(context, options);
    for (const scenario of options.scenarios) {
      samples.push(await inspectScenario(page, scenario, options));
    }
    const failures = samples.filter((sample) => !sample.ok);
    writeJson({
      ok: failures.length === 0,
      baseUrl: options.baseUrl,
      samples: samples.map(summarizeSample),
      failures: failures.map(summarizeSample)
    });
    if (failures.length) {
      await writeFailureArtifacts(page, samples);
      process.exitCode = 1;
    }
  }, { viewport: { width: 1366, height: 900 } });
}

async function loginIfConfigured(context, options) {
  if (!options.username || !options.password) return;
  await loginRequest(context.request, options);
}

async function inspectScenario(page, scenario, options) {
  await page.goto(`${options.baseUrl}${scenario.path}`, { waitUntil: "domcontentloaded" });
  const readyError = await waitForDirectoryReady(page, scenario, options)
    .then(() => "")
    .catch((error) => error.message || String(error));
  if (readyError) {
    const snapshot = await captureDirectorySnapshot(page, scenario);
    return {
      name: scenario.name,
      path: scenario.path,
      href: snapshot.href,
      expected: scenario.expected,
      readyError,
      readyText: snapshot.text.slice(0, 220),
      bodyText: snapshot.bodyText.slice(0, 300),
      loadingRegression: snapshot.loading,
      backendDisconnected: snapshot.backendDisconnected,
      timeline: [snapshot],
      ok: false
    };
  }
  const readySnapshot = await captureDirectorySnapshot(page, scenario);
  const timeline = [];
  const startedAt = Date.now();
  let loadingRegression = false;

  while (Date.now() - startedAt < options.monitorMs) {
    await page.waitForTimeout(options.sampleMs);
    const snapshot = await captureDirectorySnapshot(page, scenario);
    timeline.push(snapshot);
    if (snapshot.loading) loadingRegression = true;
  }

  const backendDisconnected = readySnapshot.backendDisconnected;
  return {
    name: scenario.name,
    path: scenario.path,
    href: readySnapshot.href,
    expected: scenario.expected,
    readyText: readySnapshot.text.slice(0, 220),
    loadingRegression,
    backendDisconnected,
    timeline,
    ok: !loadingRegression && !backendDisconnected
  };
}

async function waitForDirectoryReady(page, scenario, options) {
  await page.waitForFunction(({ expected, rootSelector }) => {
    const snapshot = captureFallback(expected, rootSelector);
    return snapshot.text.length > 0 && !snapshot.loading && snapshot.hasExpectedText;

    function captureFallback(label, selector) {
      const root = (selector ? document.querySelector(selector) : null) || document.querySelector("#entryDetail") || document.querySelector("main") || document.body;
      const report = root.querySelector(".company-list-report") || root.querySelector("[role='list']") || root;
      const text = (report?.textContent || root?.textContent || "").replace(/\s+/g, " ").trim();
      const bodyText = (document.body?.textContent || "").replace(/\s+/g, " ").trim();
      return {
        bodyText,
        hasExpectedText: !label || bodyText.includes(label),
        loading: /正在加载/.test(text),
        text
      };
    }
  }, { expected: scenario.expected, rootSelector: scenario.rootSelector || "" }, { timeout: options.timeoutMs });
}

async function captureDirectorySnapshot(page, scenario) {
  return page.evaluate(({ expected, rootSelector }) => {
    const root = (rootSelector ? document.querySelector(rootSelector) : null) || document.querySelector("#entryDetail") || document.querySelector("main") || document.body;
    const report = root.querySelector(".company-list-report") || root.querySelector("[role='list']") || root;
    const text = (report?.textContent || root?.textContent || "").replace(/\s+/g, " ").trim();
    const bodyText = (document.body?.textContent || "").replace(/\s+/g, " ").trim();
    return {
      href: location.href,
      text: text.slice(0, 600),
      bodyText: bodyText.slice(0, 1000),
      loading: /正在加载/.test(text),
      hasExpectedText: !expected || bodyText.includes(expected),
      backendDisconnected: bodyText.includes("后端未连接")
    };
  }, { expected: scenario.expected, rootSelector: scenario.rootSelector || "" });
}

async function writeFailureArtifacts(page, samples) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "directory-stability-smoke-failure.png"), fullPage: true });
  await fs.writeFile(path.join(dir, "directory-stability-smoke-failure.json"), JSON.stringify(samples, null, 2));
}

function readOptions(argv, env) {
  const args = parseArgs(argv);
  const scenarioNames = new Set(String(args.scenarios || env.WIKI_DIRECTORY_STABILITY_SCENARIOS || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean));
  return {
    baseUrl: String(args.url || env.WIKI_SMOKE_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: Number.parseInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 10) || 20000,
    monitorMs: Number.parseInt(args.monitor || env.WIKI_DIRECTORY_STABILITY_MONITOR_MS, 10) || 1500,
    sampleMs: Number.parseInt(args.sample || env.WIKI_DIRECTORY_STABILITY_SAMPLE_MS, 10) || 100,
    scenarios: scenarioNames.size
      ? DEFAULT_SCENARIOS.filter((scenario) => scenarioNames.has(scenario.name))
      : DEFAULT_SCENARIOS
  };
}

function summarizeSample(sample = {}) {
  const loadingSamples = (sample.timeline || []).filter((item) => item.loading).length;
  return {
    name: sample.name,
    ok: Boolean(sample.ok),
    href: sample.href,
    expected: sample.expected,
    readyError: sample.readyError || "",
    loadingRegression: Boolean(sample.loadingRegression),
    backendDisconnected: Boolean(sample.backendDisconnected),
    loadingSamples,
    readyText: String(sample.readyText || "").slice(0, 160)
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

main().catch((error) => {
  writeStderr(error?.stack || error?.message || error);
  process.exit(1);
});
