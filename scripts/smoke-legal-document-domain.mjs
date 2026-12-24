#!/usr/bin/env node

import { withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
import { loginThroughUi } from "./smoke-legal-document-layout.mjs";

const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    baseUrl: String(args.url || env.WIKI_LEGAL_DOMAIN_SMOKE_URL || env.WIKI_SMOKE_URL || env.WIKI_PUBLIC_URL || env.MCP_PUBLIC_URL || "http://127.0.0.1:1234").replace(/\/+$/, ""),
    username: String(args.username || env.WIKI_SMOKE_USERNAME || "admin").trim(),
    password: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    headless: String(args.headless || env.WIKI_SMOKE_HEADLESS || "1") !== "0",
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 20000),
    assetOnly: Boolean(args["asset-only"]) || String(env.WIKI_LEGAL_DOMAIN_ASSET_ONLY || "0") === "1",
    requirePdfButton: String(args["require-pdf-button"] || env.WIKI_LEGAL_DOMAIN_REQUIRE_PDF_BUTTON || "1") !== "0",
    screenshotPath: String(args.screenshot || env.WIKI_LEGAL_DOMAIN_SCREENSHOT || path.join(repoRoot, "tmp", "legal-document-domain-smoke.png"))
  };
}

export async function runLegalDocumentDomainSmoke(options = {}) {
  const expectedAssets = await readExpectedAssetVersions(options.repoRoot || repoRoot);
  return withBrowserPage(options, async (page, context) => {
    const assetSnapshot = await captureAssetSnapshot(context, options.baseUrl, expectedAssets);
    const assetResult = evaluateLegalDomainAssetSnapshot(assetSnapshot, expectedAssets);
    if (options.assetOnly || !assetResult.ok) {
      return { ...assetResult, expectedAssets, assetSnapshot, uiSnapshot: null };
    }

    await loginThroughUi(page, options);
    await page.goto(`${options.baseUrl}/?view=legal`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#legalDocumentView .legal-qa-panel", { timeout: options.timeoutMs });
    await page.waitForFunction(() => !document.querySelector("#authOverlay"), null, { timeout: options.timeoutMs }).catch(() => {});
    await page.waitForTimeout(800);
    const uiSnapshot = await captureUiSnapshot(page);
    const uiResult = evaluateLegalDomainUiSnapshot(uiSnapshot, {
      requirePdfButton: options.requirePdfButton
    });
    const result = {
      ok: assetResult.ok && uiResult.ok,
      failures: [...assetResult.failures, ...uiResult.failures],
      expectedAssets,
      assetSnapshot,
      uiSnapshot
    };
    if (!result.ok) await writeFailureArtifacts(page, options, result);
    return result;
  }, { viewport: { width: 2000, height: 1200 } });
}

export function evaluateLegalDomainAssetSnapshot(snapshot = {}, expectedAssets = {}) {
  const failures = [];
  if (snapshot.htmlStatus !== 200) failures.push(`domain legal HTML returned ${snapshot.htmlStatus || "no status"}`);
  if (!snapshot.referencesExpectedStyles) failures.push(`domain HTML does not reference styles.css?v=${expectedAssets.stylesVersion || ""}`);
  if (!snapshot.referencesExpectedBundle) failures.push(`domain HTML does not reference frontend-shell-bundle.js?v=${expectedAssets.bundleVersion || ""}`);
  if (snapshot.referencesStaleStyles) failures.push("domain HTML still references stale styles.css query versions");
  if (snapshot.referencesStaleBundle) failures.push("domain HTML still references stale frontend shell bundle query versions");
  if (snapshot.stylesStatus !== 200) failures.push(`domain styles asset returned ${snapshot.stylesStatus || "no status"}`);
  if (snapshot.bundleStatus !== 200) failures.push(`domain shell bundle asset returned ${snapshot.bundleStatus || "no status"}`);
  return { ok: failures.length === 0, failures };
}

export function evaluateLegalDomainUiSnapshot(snapshot = {}, options = {}) {
  const failures = [];
  if (!snapshot.legalViewVisible) failures.push("legal view is not visible on domain entry");
  if (!snapshot.qaPanelFound) failures.push("legal QA panel is missing on domain entry");
  if (!snapshot.readerPanelFound) failures.push("legal preview panel is missing on domain entry");
  if (!snapshot.questionInputFound) failures.push("legal question input is missing on domain entry");
  if (!snapshot.submitButtonFound) failures.push("legal submit button is missing on domain entry");
  if (options.requirePdfButton !== false && snapshot.pdfButtonCount < 1) failures.push("legal history has no visible PDF export buttons");
  if (snapshot.pdfButtonCount > 0 && snapshot.pdfIconCount !== snapshot.pdfButtonCount) {
    failures.push(`PDF export icons ${snapshot.pdfIconCount} do not match buttons ${snapshot.pdfButtonCount}`);
  }
  if (snapshot.pdfButtonsWithOldText > 0) failures.push("PDF export buttons still show legacy text");
  return { ok: failures.length === 0, failures };
}

async function readExpectedAssetVersions(rootDir) {
  const metaPath = path.join(rootDir, "vendor", "frontend-shell-bundle.meta.json");
  const meta = JSON.parse(await fs.readFile(metaPath, "utf8"));
  return {
    stylesVersion: meta.assets?.styles?.version || "",
    bundleVersion: meta.assets?.frontendShellBundle?.version || ""
  };
}

async function captureAssetSnapshot(context, baseUrl, expectedAssets) {
  const legalUrl = `${baseUrl}/?view=legal`;
  const htmlResponse = await context.request.get(legalUrl, { maxRedirects: 2 });
  const html = await htmlResponse.text();
  const stylesResponse = await context.request.get(`${baseUrl}/styles.css?v=${encodeURIComponent(expectedAssets.stylesVersion)}`);
  const bundleResponse = await context.request.get(`${baseUrl}/vendor/frontend-shell-bundle.js?v=${encodeURIComponent(expectedAssets.bundleVersion)}`);
  return {
    legalUrl,
    htmlStatus: htmlResponse.status(),
    htmlHeaders: selectedHeaders(htmlResponse.headers()),
    stylesStatus: stylesResponse.status(),
    stylesHeaders: selectedHeaders(stylesResponse.headers()),
    bundleStatus: bundleResponse.status(),
    bundleHeaders: selectedHeaders(bundleResponse.headers()),
    referencesExpectedStyles: html.includes(`styles.css?v=${expectedAssets.stylesVersion}`),
    referencesExpectedBundle: html.includes(`frontend-shell-bundle.js?v=${expectedAssets.bundleVersion}`),
    referencesStaleStyles: findStaleAssetReference(html, "styles.css", expectedAssets.stylesVersion),
    referencesStaleBundle: findStaleAssetReference(html, "frontend-shell-bundle.js", expectedAssets.bundleVersion),
    htmlTextStart: html.replace(/\s+/g, " ").trim().slice(0, 300)
  };
}

async function captureUiSnapshot(page) {
  return page.evaluate(() => {
    const pdfButtons = Array.from(document.querySelectorAll("[data-legal-export-pdf]"));
    return {
      href: location.href,
      legalViewVisible: Boolean(document.querySelector("#view-legal") && getComputedStyle(document.querySelector("#view-legal")).display !== "none"),
      qaPanelFound: Boolean(document.querySelector(".legal-qa-panel")),
      readerPanelFound: Boolean(document.querySelector(".legal-reader-panel")),
      questionInputFound: Boolean(document.querySelector(".legal-question-form input, .legal-question-form textarea")),
      submitButtonFound: Boolean(document.querySelector(".legal-question-form button[type='submit']")),
      pdfButtonCount: pdfButtons.length,
      pdfIconCount: pdfButtons.filter((button) => button.querySelector(".legal-pdf-icon")).length,
      pdfButtonsWithOldText: pdfButtons.filter((button) => /下载\s*PDF/i.test(button.textContent || "")).length,
      pdfButtonLabels: pdfButtons.slice(0, 5).map((button) => ({
        text: (button.textContent || "").replace(/\s+/g, " ").trim(),
        ariaLabel: button.getAttribute("aria-label") || "",
        title: button.getAttribute("title") || ""
      }))
    };
  });
}

function findStaleAssetReference(html, filename, expectedVersion) {
  const pattern = new RegExp(`${escapeRegExp(filename)}\\?v=([^"'&<>\\s]+)`, "g");
  for (const match of html.matchAll(pattern)) {
    if (match[1] && match[1] !== expectedVersion) return true;
  }
  return false;
}

function selectedHeaders(headers = {}) {
  return {
    "cache-control": headers["cache-control"] || "",
    "cf-cache-status": headers["cf-cache-status"] || "",
    etag: headers.etag || "",
    "last-modified": headers["last-modified"] || "",
    "content-type": headers["content-type"] || ""
  };
}

async function writeFailureArtifacts(page, options, result) {
  const screenshotPath = options.screenshotPath || path.join(process.cwd(), "tmp", "legal-document-domain-smoke.png");
  const jsonPath = screenshotPath.replace(/\.png$/i, ".json");
  await fs.mkdir(path.dirname(screenshotPath), { recursive: true });
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await fs.writeFile(jsonPath, JSON.stringify(result, null, 2));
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

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  const result = await runLegalDocumentDomainSmoke(options);
  writeJson({
    ok: result.ok,
    baseUrl: options.baseUrl,
    assetOnly: options.assetOnly,
    expectedAssets: result.expectedAssets,
    assetSnapshot: result.assetSnapshot,
    uiSnapshot: result.uiSnapshot,
    failures: result.failures
  });
  if (!result.ok) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
