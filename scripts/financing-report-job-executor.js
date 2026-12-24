"use strict";

const { spawn: defaultSpawn } = require("node:child_process");
const { readFile } = require("node:fs/promises");
const path = require("node:path");

const {
  buildWeeklyFinancingEntryTitle
} = require("../weekly-financing/weekly-financing-digest-signals.js");
const {
  listScheduledWeeklyFinancingVariants
} = require("../weekly-financing/weekly-financing-variant-registry.js");

function createFinancingReportJobExecutor({
  rootDir,
  getRuntimeEnvValue,
  getRuntimeEnvObject,
  logger = null,
  spawn = defaultSpawn,
  runTrendReport = null,
  runWeeklyScheduledReport = null
} = {}) {
  if (!String(rootDir || "").trim()) throw new TypeError("rootDir required");
  if (typeof getRuntimeEnvValue !== "function") throw new TypeError("getRuntimeEnvValue required");
  if (typeof getRuntimeEnvObject !== "function") throw new TypeError("getRuntimeEnvObject required");

  async function execute(job, context = {}) {
    const { signal } = context;
    assertNotAborted(signal);
    if (job.kind === "weekly" && runWeeklyScheduledReport) return runWeeklyScheduledReport(job, context);
    if (job.kind === "weekly") return runWeeklyReport(job, { signal });
    if (job.kind === "monthly") return runMonthlyTrendReport(job, { signal });
    if (job.kind === "semiannual") return runChinaTrendReport(job, { signal });
    throw new Error(`Unknown financing report job kind: ${job.kind}`);
  }

  async function runWeeklyReport(job, { signal } = {}) {
    const completed = [];
    const failures = [];
    for (const variant of listScheduledWeeklyFinancingVariants()) {
      assertNotAborted(signal);
      try {
        await runWeeklyVariant(job, variant, { signal });
        completed.push(variant);
      } catch (error) {
        if (isAbortError(error)) throw error;
        failures.push(`${variant}: ${error.message || String(error)}`);
        logger?.error?.(`weekly variant failed variant=${variant}: ${error.message || String(error)}`);
      }
    }
    if (failures.length) throw new Error(`Weekly variants failed: ${failures.join("; ")}`);
    return { variants: completed };
  }

  async function runWeeklyVariant(job, variant, { signal } = {}) {
    const outputDir = path.join("data", "weekly-financing", `${variant}_${job.from}_${job.to}`);
    const entryId = `weekly_${variant}_financing_brief_${job.from}_${job.to}`;
    if (await isCompletedWeeklyVariant(outputDir)) {
      logger?.info?.(`weekly variant already completed variant=${variant} outputDir=${outputDir}`);
      return { variant, entryId, outputDir, skipped: true };
    }
    await runNodeScript("scripts/weekly-financing-digest.mjs", [
      `--from=${job.from}`,
      `--to=${job.to}`,
      `--variant=${variant}`,
      "--run-research",
      `--research-run-key=${job.key}:${variant}`,
      "--min-companies=10",
      `--output-dir=${outputDir}`
    ], { signal });
    await runNodeScript("scripts/publish-weekly-financing-brief.mjs", [
      `--from=${job.from}`,
      `--to=${job.to}`,
      `--dir=${outputDir}`,
      `--id=${entryId}`,
      `--title=${buildWeeklyFinancingEntryTitle(variant, job)}`
    ], { signal });
    if (getRuntimeEnvValue("WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED") !== "1") {
      await runNodeScript("scripts/send-weekly-financing-email.mjs", [
        `--dir=${outputDir}`,
        `--entry-id=${entryId}`
      ], { signal });
    } else {
      logger?.info?.(`weekly delivery deferred variant=${variant} entryId=${entryId}`);
    }
    return { variant, entryId, outputDir, skipped: false };
  }

  async function runChinaTrendReport(job, { signal } = {}) {
    if (runTrendReport) {
      return runTrendReport({
        variant: "cn",
        from: job.from,
        to: job.to,
        runResearch: true,
        publish: true,
        title: job.title
      }, { signal });
    }
    await runNodeScript("scripts/china-financing-trend-report.mjs", [
      `--from=${job.from}`,
      `--to=${job.to}`,
      "--run-research",
      "--publish",
      `--title=${job.title}`
    ], { signal });
    return { kind: job.kind, from: job.from, to: job.to };
  }

  async function runMonthlyTrendReport(job, { signal } = {}) {
    if (runTrendReport) {
      return runTrendReport({
        variant: job.variant,
        from: job.from,
        to: job.to,
        runResearch: true,
        publish: true,
        title: job.title
      }, { signal });
    }
    await runNodeScript("scripts/financing-trend-report.mjs", [
      `--variant=${job.variant}`,
      `--from=${job.from}`,
      `--to=${job.to}`,
      "--run-research",
      "--publish",
      `--title=${job.title}`
    ], { signal });
    return { kind: job.kind, variant: job.variant, from: job.from, to: job.to };
  }

  async function isCompletedWeeklyVariant(outputDir) {
    try {
      const text = await readFile(path.join(rootDir, outputDir, "digest.json"), "utf8");
      const digest = JSON.parse(text);
      const deliveryComplete = digest?.email?.status === "sent"
        || (getRuntimeEnvValue("WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED") === "1"
          && digest?.email?.status === "queued"
          && digest?.publication?.status === "published");
      return String(digest?.research?.status || "").startsWith("completed") && deliveryComplete;
    } catch {
      return false;
    }
  }

  async function runNodeScript(scriptPath, args = [], { signal } = {}) {
    assertNotAborted(signal);
    const childArgs = [scriptPath, ...args];
    logger?.info?.(`exec ${["node", ...childArgs].map(shellQuote).join(" ")}`);
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, childArgs, {
        cwd: rootDir,
        env: getRuntimeEnvObject(),
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stderr = "";
      let settled = false;
      let abortFailure = null;
      let killTimer = null;
      const abort = () => {
        abortFailure = abortError(signal?.reason);
        child.kill("SIGTERM");
        killTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
        killTimer.unref?.();
      };
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (killTimer) clearTimeout(killTimer);
        signal?.removeEventListener?.("abort", abort);
        callback(value);
      };
      signal?.addEventListener?.("abort", abort, { once: true });
      child.stdout?.on("data", (chunk) => {
        for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) logger?.info?.(`child ${line}`);
      });
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
        for (const line of String(chunk).split(/\r?\n/).filter(Boolean)) logger?.error?.(`child ${line}`);
      });
      child.on("error", (error) => finish(reject, error));
      child.on("exit", (code) => {
        if (abortFailure) return finish(reject, abortFailure);
        if (code === 0) finish(resolve);
        else finish(reject, new Error(`${scriptPath} exited with code ${code}${stderr ? `: ${stderr.slice(-1000)}` : ""}`));
      });
    });
  }

  return Object.freeze({ execute, isCompletedWeeklyVariant, runNodeScript });
}

function assertNotAborted(signal) {
  if (signal?.aborted) throw abortError(signal.reason);
}

function abortError(reason) {
  const error = new Error(reason?.message || reason || "Financing report execution aborted");
  error.name = "AbortError";
  return error;
}

function isAbortError(error) {
  return error?.name === "AbortError";
}

function shellQuote(value = "") {
  const text = String(value || "");
  return /[\s"'$]/.test(text) ? JSON.stringify(text) : text;
}

module.exports = { createFinancingReportJobExecutor };
