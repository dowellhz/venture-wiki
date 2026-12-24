#!/usr/bin/env node

import { withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";
import { loginThroughUi, readOptions } from "./smoke-legal-document-layout.mjs";

const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const legalPreviewFontRange = Object.freeze({ min: 14, max: 16 });

export async function runLegalDocumentPreviewSmoke(options = {}) {
  return withBrowserPage(options, async (page) => {
    await loginThroughUi(page, options, "legal-document-preview");
    await page.waitForSelector("#legalDocumentView .legal-reader-panel", { timeout: options.timeoutMs });
    await page.waitForSelector("[data-legal-file]", { timeout: options.timeoutMs });
    await page.waitForTimeout(500);

    const beforeClick = await captureLegalPreviewSnapshot(page);
    const citationPreview = await exerciseCitationPreview(page, options);
    const firstFileId = await page.locator("[data-legal-file]").first().evaluate((node) => node.dataset.legalFile || "");
    await page.locator("[data-legal-file]").first().click();
    await page.waitForFunction((fileId) => {
      const reader = document.querySelector(".legal-reader");
      return Boolean(reader && !reader.querySelector(".legal-reader-empty") && (!fileId || reader.dataset.legalReaderFile === fileId));
    }, firstFileId, { timeout: options.timeoutMs });
    await page.waitForTimeout(500);

    const afterClick = await captureLegalPreviewSnapshot(page);
    const result = evaluateLegalPreviewSnapshot({ beforeClick, citationPreview, afterClick });
    if (!result.ok) await writeFailureArtifacts(page, { ...result, beforeClick, citationPreview, afterClick });
    return { ...result, beforeClick, citationPreview, afterClick };
  }, { viewport: { width: 2000, height: 1200 } });
}

export function evaluateLegalPreviewSnapshot(snapshot = {}) {
  const failures = [];
  const { beforeClick = {}, afterClick = {} } = snapshot;
  if (!beforeClick.readerPanelFound) failures.push("legal preview panel is missing before file click");
  if (!beforeClick.fileItemCount) failures.push("legal file list has no clickable files");
  if (!afterClick.readerFound) failures.push("legal preview reader did not render after file click");
  if (!afterClick.previewHasContent) failures.push("legal preview has no readable content after file click");
  if (!afterClick.panelVisibleFromTop) failures.push("legal preview panel is not brought back into view after file click");
  if (!afterClick.previewViewportUsable) failures.push("legal preview viewport is too small after file click");
  if (snapshot.citationPreview?.citationCount > 0) {
    if (!snapshot.citationPreview.readerFound) failures.push("legal citation preview did not render text");
    if (snapshot.citationPreview.visibleLineNumberCount > 0) failures.push("legal citation preview still shows line numbers");
    if (
      snapshot.citationPreview.previewFontPx < legalPreviewFontRange.min
      || snapshot.citationPreview.previewFontPx > legalPreviewFontRange.max
    ) {
      failures.push(
        `legal citation preview font ${snapshot.citationPreview.previewFontPx}px is outside ${legalPreviewFontRange.min}-${legalPreviewFontRange.max}px`
      );
    }
    if (snapshot.citationPreview.contentOverflowsPanel) failures.push("legal citation preview content overflows the preview panel");
  }
  return { ok: failures.length === 0, failures };
}

async function exerciseCitationPreview(page, options = {}) {
  const citationCount = await page.locator("[data-legal-citation-file]").count();
  if (!citationCount) return { citationCount: 0 };
  await page.locator("[data-legal-citation-file]").first().click();
  await page.waitForSelector(".legal-reader pre", { timeout: options.timeoutMs });
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const panel = document.querySelector(".legal-reader-panel");
    const reader = document.querySelector(".legal-reader");
    const title = reader?.querySelector?.(".legal-reader-title");
    const pre = reader?.querySelector?.("pre");
    const style = pre ? getComputedStyle(pre) : null;
    const panelRect = panel?.getBoundingClientRect?.();
    const readerRect = reader?.getBoundingClientRect?.();
    const titleRect = title?.getBoundingClientRect?.();
    const preRect = pre?.getBoundingClientRect?.();
    const outsidePanel = (rect) => Boolean(panelRect && rect && (rect.left < panelRect.left - 1 || rect.right > panelRect.right + 1));
    return {
      citationCount: document.querySelectorAll("[data-legal-citation-file]").length,
      readerFound: Boolean(reader && pre),
      visibleLineNumberCount: reader?.querySelectorAll?.("pre span > b")?.length || 0,
      previewFontPx: style ? Number.parseFloat(style.fontSize) : 0,
      previewLineHeight: style?.lineHeight || "",
      contentOverflowsPanel: Boolean(
        outsidePanel(readerRect)
        || outsidePanel(titleRect)
        || outsidePanel(preRect)
        || (panel && panel.scrollWidth > panel.clientWidth + 4)
        || (reader && reader.scrollWidth > reader.clientWidth + 4)
        || (pre && pre.scrollWidth > pre.clientWidth + 4)
      ),
      panelWidth: Math.round(panelRect?.width || 0),
      readerWidth: Math.round(readerRect?.width || 0),
      titleWidth: Math.round(titleRect?.width || 0),
      preWidth: Math.round(preRect?.width || 0),
      previewTextStart: pre?.textContent?.replace(/\s+/g, " ").trim().slice(0, 300) || ""
    };
  });
}

async function captureLegalPreviewSnapshot(page) {
  return page.evaluate(() => {
    const readerPanel = document.querySelector(".legal-reader-panel");
    const reader = document.querySelector(".legal-reader");
    const iframe = reader?.querySelector?.("iframe");
    const pre = reader?.querySelector?.("pre");
    const empty = reader?.querySelector?.(".legal-reader-empty");
    const panelRect = readerPanel?.getBoundingClientRect?.();
    const readerRect = reader?.getBoundingClientRect?.();
    const fileItems = Array.from(document.querySelectorAll("[data-legal-file]"));
    const previewText = reader?.textContent?.replace(/\s+/g, " ").trim() || "";
    const panelTop = Math.round(panelRect?.top || 0);
    const panelBottom = Math.round(panelRect?.bottom || 0);
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;

    return {
      href: location.href,
      readerPanelFound: Boolean(readerPanel),
      readerFound: Boolean(reader),
      emptyFound: Boolean(empty),
      fileItemCount: fileItems.length,
      firstFileText: fileItems[0]?.textContent?.replace(/\s+/g, " ").trim().slice(0, 200) || "",
      panelTop,
      panelBottom,
      panelHeight: Math.round(panelRect?.height || 0),
      readerHeight: Math.round(readerRect?.height || 0),
      iframeFound: Boolean(iframe),
      iframeSrc: iframe?.getAttribute?.("src") || "",
      preFound: Boolean(pre),
      previewTextStart: previewText.slice(0, 300),
      previewHasContent: Boolean(iframe?.getAttribute?.("src") || pre?.textContent?.trim() || (previewText && !empty)),
      panelVisibleFromTop: panelTop >= -4 && panelTop <= 120,
      previewViewportUsable: panelBottom > Math.min(viewportHeight * 0.6, viewportHeight - 80)
    };
  });
}

async function writeFailureArtifacts(page, result) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "legal-document-preview-smoke-failure.png"), fullPage: true });
  await fs.writeFile(path.join(dir, "legal-document-preview-smoke-failure.json"), JSON.stringify(result, null, 2));
}

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  const result = await runLegalDocumentPreviewSmoke(options);
  writeJson({
    ok: result.ok,
    baseUrl: options.baseUrl,
    beforeClick: result.beforeClick,
    citationPreview: result.citationPreview,
    afterClick: result.afterClick,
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
