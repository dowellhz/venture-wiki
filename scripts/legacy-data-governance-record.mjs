#!/usr/bin/env node

import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import { countRepairableDebt } from "./audit-legacy-data-helpers.mjs";

const { writeJson, writeStderr } = cliOutput;

export function parseArgs(argv = [], env = process.env) {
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
  return {
    input: String(args.input || env.LEGACY_DATA_GOVERNANCE_RECORD_INPUT || "").trim(),
    output: String(args.output || env.LEGACY_DATA_GOVERNANCE_RECORD_OUTPUT || "data/legacy-governance-observations.jsonl").trim(),
    evaluateOnly: args["evaluate-only"] === "1" || args["evaluate-only"] === true,
    windowDays: parsePositiveInt(args["window-days"] || env.LEGACY_DATA_GOVERNANCE_WINDOW_DAYS, 14),
    minCount: parsePositiveInt(args["min-count"] || env.LEGACY_DATA_GOVERNANCE_MIN_COUNT, 7),
    now: String(args.now || env.LEGACY_DATA_GOVERNANCE_NOW || "").trim()
  };
}

export async function runLegacyDataGovernanceRecord(options = {}) {
  const normalized = {
    input: options.input || "",
    output: options.output || "data/legacy-governance-observations.jsonl",
    evaluateOnly: options.evaluateOnly === true,
    windowDays: parsePositiveInt(options.windowDays, 14),
    minCount: parsePositiveInt(options.minCount, 7),
    now: options.now || new Date().toISOString(),
    readText: options.readText || ((filePath) => readFile(filePath, "utf8")),
    appendText: options.appendText || ((filePath, text) => appendFile(filePath, text))
  };
  const existingText = await normalized.readText(normalized.output).catch(() => "");
  const existingRecords = parseObservationRecords(existingText);
  let records = existingRecords;
  let appended = 0;

  if (!normalized.evaluateOnly) {
    const inputText = normalized.input
      ? await normalized.readText(normalized.input)
      : await readStdin();
    const checkResult = JSON.parse(inputText);
    const nextRecords = buildObservationRecords(checkResult, { now: normalized.now });
    if (nextRecords.length) {
      await normalized.appendText(normalized.output, `${nextRecords.map((record) => JSON.stringify(record)).join("\n")}\n`);
      records = existingRecords.concat(nextRecords);
      appended = nextRecords.length;
    }
  }

  const evaluation = evaluateObservationWindow(records, {
    now: normalized.now,
    windowDays: normalized.windowDays,
    minCount: normalized.minCount
  });
  return {
    ok: evaluation.ready,
    output: normalized.output,
    appended,
    evaluation
  };
}

export function buildObservationRecords(checkResult = {}, { now = new Date().toISOString() } = {}) {
  const exitDomains = checkResult.exitReadiness?.domains;
  if (Array.isArray(exitDomains) && exitDomains.length) {
    return exitDomains.map((item) => ({
      at: now,
      domain: item.domain,
      blockingDebt: Number(item.metrics?.blockingDebt || 0),
      repairableDebt: Number(item.metrics?.repairableDebt || 0),
      dryRunChanged: Number(item.metrics?.dryRunChanged || 0),
      ok: item.exitCriteria?.no_blocking_debt === true
        && item.exitCriteria?.no_repairable_debt === true
        && item.exitCriteria?.no_dry_run_changes === true
    }));
  }

  const auditDomains = Array.isArray(checkResult.audit?.domains) ? checkResult.audit.domains : [];
  const dryDomains = Array.isArray(checkResult.backfillDryRun?.domains) ? checkResult.backfillDryRun.domains : [];
  const domains = new Set([...auditDomains.map((item) => item.domain), ...dryDomains.map((item) => item.domain)].filter(Boolean));
  if (!domains.size && checkResult.domain && checkResult.domain !== "all") domains.add(checkResult.domain);
  return Array.from(domains).map((domain) => {
    const audit = auditDomains.find((item) => item.domain === domain) || checkResult.audit || {};
    const dryRun = dryDomains.find((item) => item.domain === domain) || checkResult.backfillDryRun || {};
    const summary = audit.summary || {};
    const blockingDebt = Number(summary.blocking || 0);
    const repairableDebt = countRepairableDebt(summary);
    const dryRunChanged = Number(dryRun.changed || 0);
    return {
      at: now,
      domain,
      blockingDebt,
      repairableDebt,
      dryRunChanged,
      ok: blockingDebt === 0 && repairableDebt === 0 && dryRunChanged === 0
    };
  });
}

export function parseObservationRecords(text = "") {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((record) => record && record.domain);
}

export function evaluateObservationWindow(records = [], options = {}) {
  const nowMs = Date.parse(options.now || new Date().toISOString());
  const windowDays = parsePositiveInt(options.windowDays, 14);
  const minCount = parsePositiveInt(options.minCount, 7);
  const startMs = nowMs - windowDays * 24 * 60 * 60 * 1000;
  const byDomain = new Map();
  for (const record of records) {
    const atMs = Date.parse(record.at || "");
    if (!Number.isFinite(atMs) || atMs < startMs || atMs > nowMs) continue;
    const list = byDomain.get(record.domain) || [];
    list.push(record);
    byDomain.set(record.domain, list);
  }
  const domains = Array.from(byDomain.entries()).map(([domain, items]) => {
    const failingRecords = items.filter((item) => Number(item.blockingDebt || 0) > 0
      || Number(item.repairableDebt || 0) > 0
      || Number(item.dryRunChanged || 0) > 0
      || item.ok === false);
    return {
      domain,
      satisfied: items.length >= minCount && failingRecords.length === 0,
      windowDays,
      count: items.length,
      failing: failingRecords.length,
      latestAt: items.map((item) => item.at).sort().at(-1) || ""
    };
  }).sort((left, right) => left.domain.localeCompare(right.domain));
  return {
    ready: domains.length > 0 && domains.every((item) => item.satisfied),
    windowDays,
    minCount,
    domains
  };
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { text += chunk; });
    process.stdin.on("end", () => resolve(text));
    process.stdin.on("error", reject);
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runLegacyDataGovernanceRecord(options);
  writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
