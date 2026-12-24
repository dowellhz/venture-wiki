#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import { readSmokeOptions, withBrowserPage } from "./smoke-playwright-harness.mjs";

const { writeJson, writeStderr } = cliOutput;

export async function runResearchFigureRenderSmoke(options = readSmokeOptions()) {
  return withBrowserPage(options, async (page) => {
    await page.goto("/?smoke=research-figure-render", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof window.WikiMarkdownRenderer?.renderMarkdownDocument === "function");
    const snapshot = await page.evaluate(async () => {
      const host = document.createElement("article");
      host.className = "research-report-markdown";
      host.innerHTML = window.WikiMarkdownRenderer.renderMarkdownDocument([
        "# 研究图表",
        "",
        "![固定回归图片](/assets/site-icon.png)"
      ].join("\n"));
      document.body.replaceChildren(host);
      const image = host.querySelector("img");
      if (!image) return { imageCount: 0, complete: false, width: 0, height: 0 };
      if (!image.complete) await new Promise((resolve) => image.addEventListener("load", resolve, { once: true }));
      return { imageCount: host.querySelectorAll("img").length, complete: image.complete, width: image.naturalWidth, height: image.naturalHeight };
    });
    const ok = snapshot.imageCount === 1 && snapshot.complete && snapshot.width > 0 && snapshot.height > 0;
    return { ok, gate: "research-figure-render", snapshot };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runResearchFigureRenderSmoke().then((result) => {
    writeJson(result);
    if (!result.ok) process.exitCode = 1;
  }).catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}
