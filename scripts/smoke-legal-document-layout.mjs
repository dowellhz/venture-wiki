#!/usr/bin/env node

import { withBrowserPage } from "./smoke-playwright-harness.mjs";
import fs from "node:fs/promises";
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
    timeoutMs: parsePositiveInt(args.timeout || env.WIKI_SMOKE_TIMEOUT_MS, 20000),
    minQaRatio: Number.parseFloat(args["min-qa-ratio"] || env.WIKI_SMOKE_LEGAL_MIN_QA_RATIO || "0.64"),
    maxQaRatio: Number.parseFloat(args["max-qa-ratio"] || env.WIKI_SMOKE_LEGAL_MAX_QA_RATIO || "0.76")
  };
}

export async function runLegalDocumentLayoutSmoke(options = {}) {
  return withBrowserPage(options, async (page) => {
    await loginThroughUi(page, options);
    await page.waitForSelector("#legalDocumentView .legal-qa-panel", { timeout: options.timeoutMs });
    await page.waitForFunction(() => !document.querySelector("#authOverlay"), null, { timeout: options.timeoutMs }).catch(() => {});
    await page.waitForTimeout(1200);
    const snapshot = await captureLegalLayoutSnapshot(page);
    const result = evaluateLegalLayoutSnapshot(snapshot, options);
    if (!result.ok) await writeFailureArtifacts(page, { ...result, snapshot });
    return { ...result, snapshot };
  }, { viewport: { width: 2000, height: 1200 } });
}

export function evaluateLegalLayoutSnapshot(snapshot = {}, options = {}) {
  const failures = [];
  if (!snapshot.legalViewVisible) failures.push("legal view is not visible");
  if (!snapshot.qaPanelFound) failures.push("legal QA panel is missing");
  if (!snapshot.readerPanelFound) failures.push("legal preview panel is missing");
  if (!snapshot.questionFormFound) failures.push("legal question form is missing");
  if (!snapshot.textareaVisible) failures.push("legal question textarea is not visible");
  if (!snapshot.submitVisible) failures.push("legal submit button is not visible");
  if (!snapshot.formVisibleInPanel) failures.push("question form is outside the QA panel viewport");
  if (!snapshot.formLayoutStableDuringLoading) {
    failures.push(`question form layout shifts during loading (${snapshot.formLayoutShiftPx}px)`);
  }
  if (snapshot.submitTextOverflows) failures.push("legal submit button loading text overflows fixed button");
  if (!snapshot.answerHasHeight) failures.push("answer container has no usable height");
  if (snapshot.answerOverflows && !snapshot.answerCanScroll) failures.push("answer content overflows but the answer container cannot scroll");
  if (snapshot.pageScrolledDuringAnswerScroll) failures.push("answer scroll moved the page instead of the answer container");

  const minQaRatio = Number.isFinite(options.minQaRatio) ? options.minQaRatio : 0.64;
  const maxQaRatio = Number.isFinite(options.maxQaRatio) ? options.maxQaRatio : 0.76;
  if (snapshot.qaWidthRatio < minQaRatio || snapshot.qaWidthRatio > maxQaRatio) {
    failures.push(`QA width ratio ${snapshot.qaWidthRatio} outside ${minQaRatio}-${maxQaRatio}`);
  }

  return { ok: failures.length === 0, failures };
}

export async function loginThroughUi(page, options = {}, smokeName = "legal-document-layout") {
  await page.goto(`${options.baseUrl}/?view=legal&smoke=${smokeName}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    if (document.querySelector("#authLoginForm")) return true;
    if (document.querySelector("#authOverlay")) return false;
    return Boolean(document.querySelector("#legalDocumentView") || document.querySelector("main"));
  }, null, { timeout: options.timeoutMs });

  const form = page.locator("#authLoginForm");
  if (!await form.isVisible().catch(() => false)) return;
  if (!options.username || !options.password) {
    throw new Error("legal document layout smoke requires WIKI_SMOKE_USERNAME and WIKI_SMOKE_PASSWORD for UI login");
  }
  await page.fill("#authUsernameInput", options.username);
  await page.fill("#authPasswordInput", options.password);
  await Promise.all([
    page.waitForFunction(() => !document.querySelector("#authOverlay"), null, { timeout: options.timeoutMs }),
    page.locator("#authLoginForm button[type='submit']").click()
  ]);
}

async function captureLegalLayoutSnapshot(page) {
  return page.evaluate(() => {
    const legalView = document.querySelector("#view-legal");
    const readerPanel = document.querySelector(".legal-reader-panel");
    const qaPanel = document.querySelector(".legal-qa-panel");
    const answer = document.querySelector(".legal-current-answer");
    const form = document.querySelector(".legal-question-form");
    const modeSelect = document.querySelector(".legal-question-form select");
    const textarea = document.querySelector(".legal-question-form textarea");
    const submit = document.querySelector(".legal-question-form button[type='submit']");
    const readerRect = readerPanel?.getBoundingClientRect?.();
    const qaRect = qaPanel?.getBoundingClientRect?.();
    const answerRect = answer?.getBoundingClientRect?.();
    const formRect = form?.getBoundingClientRect?.();
    const bodyScrollBefore = window.scrollY;
    if (answer) answer.scrollTop = 0;
    const answerScrollBefore = answer?.scrollTop || 0;
    if (answer) answer.scrollTop = answer.scrollHeight;
    const answerScrollAfter = answer?.scrollTop || 0;
    const bodyScrollAfter = window.scrollY;
    const totalWidth = (readerRect?.width || 0) + (qaRect?.width || 0);
    const captureRect = (node) => {
      const rect = node?.getBoundingClientRect?.();
      return rect ? {
        left: Number(rect.left.toFixed(2)),
        width: Number(rect.width.toFixed(2))
      } : { left: 0, width: 0 };
    };
    const beforeLoading = {
      select: captureRect(modeSelect),
      textarea: captureRect(textarea),
      submit: captureRect(submit)
    };
    const originalSubmitText = submit?.textContent || "";
    if (submit) {
      submit.textContent = "查询中";
      submit.disabled = true;
    }
    if (modeSelect) modeSelect.disabled = true;
    if (textarea) textarea.disabled = true;
    const afterLoading = {
      select: captureRect(modeSelect),
      textarea: captureRect(textarea),
      submit: captureRect(submit)
    };
    const deltas = ["select", "textarea", "submit"].flatMap((key) => [
      Math.abs((afterLoading[key]?.left || 0) - (beforeLoading[key]?.left || 0)),
      Math.abs((afterLoading[key]?.width || 0) - (beforeLoading[key]?.width || 0))
    ]);
    const formLayoutShiftPx = Number(Math.max(0, ...deltas).toFixed(2));
    const submitTextOverflows = Boolean(submit && submit.scrollWidth > submit.clientWidth + 2);
    if (submit) {
      submit.textContent = originalSubmitText;
      submit.disabled = false;
    }
    if (modeSelect) modeSelect.disabled = false;
    if (textarea) textarea.disabled = false;

    return {
      href: location.href,
      legalViewVisible: Boolean(legalView && getComputedStyle(legalView).display !== "none"),
      readerPanelFound: Boolean(readerPanel),
      qaPanelFound: Boolean(qaPanel),
      questionFormFound: Boolean(form),
      textareaVisible: Boolean(textarea && textarea.offsetParent),
      textareaDisabled: Boolean(textarea?.disabled),
      submitVisible: Boolean(submit && submit.offsetParent),
      submitDisabled: Boolean(submit?.disabled),
      formLayoutStableDuringLoading: formLayoutShiftPx <= 1,
      formLayoutShiftPx,
      formLayoutBeforeLoading: beforeLoading,
      formLayoutAfterLoading: afterLoading,
      submitTextOverflows,
      readerWidth: Math.round(readerRect?.width || 0),
      qaWidth: Math.round(qaRect?.width || 0),
      qaWidthRatio: totalWidth ? Number(((qaRect?.width || 0) / totalWidth).toFixed(3)) : 0,
      qaPanelHeight: Math.round(qaRect?.height || 0),
      answerTop: Math.round(answerRect?.top || 0),
      answerBottom: Math.round(answerRect?.bottom || 0),
      answerClientHeight: answer?.clientHeight || 0,
      answerScrollHeight: answer?.scrollHeight || 0,
      answerHasHeight: (answer?.clientHeight || 0) > 160,
      answerOverflows: (answer?.scrollHeight || 0) > (answer?.clientHeight || 0) + 4,
      answerCanScroll: answerScrollAfter > answerScrollBefore,
      pageScrolledDuringAnswerScroll: bodyScrollAfter !== bodyScrollBefore,
      formTop: Math.round(formRect?.top || 0),
      formBottom: Math.round(formRect?.bottom || 0),
      formVisibleInPanel: Boolean(formRect && qaRect && formRect.top >= qaRect.top && formRect.bottom <= qaRect.bottom),
      pageTextStart: document.body.textContent.replace(/\s+/g, " ").trim().slice(0, 300)
    };
  });
}

async function writeFailureArtifacts(page, result) {
  const dir = path.join(process.cwd(), "tmp");
  await fs.mkdir(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, "legal-document-layout-smoke-failure.png"), fullPage: true });
  await fs.writeFile(path.join(dir, "legal-document-layout-smoke-failure.json"), JSON.stringify(result, null, 2));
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

async function main() {
  await loadEnvFile(path.join(repoRoot, ".env"));
  const options = readOptions(process.argv.slice(2), process.env);
  const result = await runLegalDocumentLayoutSmoke(options);
  writeJson({ ok: result.ok, baseUrl: options.baseUrl, snapshot: result.snapshot, failures: result.failures });
  if (!result.ok) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
