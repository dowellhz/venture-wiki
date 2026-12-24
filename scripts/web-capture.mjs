#!/usr/bin/env node

import cliOutput from "../shared/cli-output.js";
const { writeStdout, writeStderr } = cliOutput;

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit, devices } from "playwright";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUTPUT_DIR = path.join(ROOT_DIR, "data", "web-captures");
const DEFAULT_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const args = parseArgs(process.argv.slice(2));
const url = String(args.url || args._[0] || "").trim();

if (!url) {
  writeStderr("Usage: node scripts/web-capture.mjs <url> [--site name] [--browser chromium|firefox|webkit] [--state file] [--headed]");
  process.exit(2);
}

const startedAt = new Date();
const browserName = normalizeBrowserName(args.browser);
const site = sanitizePathPart(args.site || new URL(url).hostname || "site");
const captureId = `${formatTimestamp(startedAt)}_${shortHash(url)}`;
const outputDir = path.resolve(String(args.outputDir || path.join(DEFAULT_OUTPUT_DIR, site, captureId)));
const statePath = args.state
  ? path.resolve(String(args.state))
  : path.join(ROOT_DIR, "data", "browser-states", `${site}.json`);
const timeoutMs = Number(args.timeoutMs || 45000);

let browser;
try {
  await fs.mkdir(outputDir, { recursive: true });
  const browserType = { chromium, firefox, webkit }[browserName];
  browser = await browserType.launch({
    headless: args.headed ? false : true,
    args: browserName === "chromium" ? ["--disable-dev-shm-usage", "--no-sandbox"] : []
  });
  const contextOptions = {
    userAgent: String(args.userAgent || DEFAULT_USER_AGENT),
    viewport: normalizeViewport(args.viewport),
    locale: String(args.locale || "zh-CN"),
    timezoneId: String(args.timezone || "Asia/Shanghai"),
    ignoreHTTPSErrors: true
  };
  if (await fileExists(statePath)) contextOptions.storageState = statePath;
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);
  page.setDefaultNavigationTimeout(timeoutMs);

  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 15000) }).catch(() => {});
  const waitMs = Number(args.waitMs || 0);
  if (waitMs > 0) await page.waitForTimeout(Math.min(waitMs, 120000));
  await dismissCookieBanners(page);

  const title = await page.title().catch(() => "");
  const finalUrl = page.url();
  const html = await page.content();
  const text = await extractVisibleText(page);
  const screenshotPath = path.join(outputDir, "screenshot.png");
  await page.screenshot({ path: screenshotPath, fullPage: true }).catch(() => null);
  await fs.writeFile(path.join(outputDir, "page.html"), html);
  await fs.writeFile(path.join(outputDir, "page.txt"), text);
  await fs.mkdir(path.dirname(statePath), { recursive: true });
  await context.storageState({ path: statePath }).catch(() => null);

  const metadata = {
    ok: true,
    engine: "playwright",
    browser: browserName,
    url,
    finalUrl,
    title,
    status: response?.status?.() || 0,
    capturedAt: new Date().toISOString(),
    outputDir,
    statePath,
    textLength: text.length,
    htmlLength: html.length,
    screenshot: screenshotPath,
    blocked: detectBlockedPage({ title, text, finalUrl })
  };
  await fs.writeFile(path.join(outputDir, "metadata.json"), JSON.stringify(metadata, null, 2));
  writeStdout(JSON.stringify(metadata, null, 2));
} catch (error) {
  const metadata = {
    ok: false,
    engine: "playwright",
    browser: browserName,
    url,
    capturedAt: new Date().toISOString(),
    outputDir,
    statePath,
    error: error?.message || String(error)
  };
  await fs.mkdir(outputDir, { recursive: true }).catch(() => {});
  await fs.writeFile(path.join(outputDir, "metadata.json"), JSON.stringify(metadata, null, 2)).catch(() => {});
  writeStdout(JSON.stringify(metadata, null, 2));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
}

function parseArgs(argv) {
  const parsed = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      parsed._.push(arg);
      continue;
    }
    const key = arg.slice(2);
    if (key === "headed") {
      parsed.headed = true;
      continue;
    }
    parsed[key] = argv[i + 1];
    i += 1;
  }
  return parsed;
}

function normalizeBrowserName(value) {
  const name = String(value || "chromium").toLowerCase();
  return ["chromium", "firefox", "webkit"].includes(name) ? name : "chromium";
}

function normalizeViewport(value) {
  if (!value) return { width: 1365, height: 900 };
  if (String(value).toLowerCase() === "iphone") return devices["iPhone 13"].viewport;
  const match = String(value).match(/^(\d+)x(\d+)$/);
  if (!match) return { width: 1365, height: 900 };
  return { width: Number(match[1]), height: Number(match[2]) };
}

async function extractVisibleText(page) {
  return page.evaluate(() => {
    const blockedSelectors = ["script", "style", "noscript", "svg", "canvas"];
    document.querySelectorAll(blockedSelectors.join(",")).forEach((node) => node.remove());
    return Array.from(document.body?.innerText?.split(/\n+/) || [])
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  });
}

async function dismissCookieBanners(page) {
  const labels = ["Accept all", "Accept", "同意", "接受", "允许全部", "全部接受"];
  for (const label of labels) {
    const button = page.getByRole("button", { name: label }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click().catch(() => {});
      return;
    }
  }
}

function detectBlockedPage({ title = "", text = "", finalUrl = "" } = {}) {
  const value = [title, text.slice(0, 2000), finalUrl].join("\n").toLowerCase();
  if (/captcha|verify you are human|unusual traffic|security check|checkpoint|challenge/.test(value)) return "challenge";
  return "";
}

async function fileExists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

function sanitizePathPart(value) {
  return String(value || "site").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "site";
}

function formatTimestamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "Z");
}

function shortHash(value) {
  return crypto.createHash("sha1").update(String(value)).digest("hex").slice(0, 10);
}
