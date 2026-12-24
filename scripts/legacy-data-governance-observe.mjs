#!/usr/bin/env node

import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import {
  evaluateLegacyGovernance,
  runLegacyDataGovernanceCheck
} from "./legacy-data-governance-check.mjs";
import {
  buildObservationRecords,
  evaluateObservationWindow,
  parseObservationRecords
} from "./legacy-data-governance-record.mjs";

const { writeJson, writeStderr } = cliOutput;
const DEFAULT_OUTPUT = "data/legacy-governance-observations.jsonl";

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
    domain: String(args.domain || env.LEGACY_DATA_GOVERNANCE_DOMAIN || "all").trim(),
    limit: parsePositiveInt(args.limit || env.LEGACY_DATA_GOVERNANCE_LIMIT, 500),
    failOn: String(args["fail-on"] || env.LEGACY_DATA_GOVERNANCE_FAIL_ON || "blocking").trim(),
    maxRepairable: parseOptionalNonNegativeInt(args["max-repairable"] || env.LEGACY_DATA_GOVERNANCE_MAX_REPAIRABLE),
    output: String(args.output || env.LEGACY_DATA_GOVERNANCE_RECORD_OUTPUT || DEFAULT_OUTPUT).trim(),
    windowDays: parsePositiveInt(args["window-days"] || env.LEGACY_DATA_GOVERNANCE_WINDOW_DAYS, 14),
    minCount: parsePositiveInt(args["min-count"] || env.LEGACY_DATA_GOVERNANCE_MIN_COUNT, 7),
    now: String(args.now || env.LEGACY_DATA_GOVERNANCE_NOW || "").trim(),
    append: args["no-append"] !== "1"
  };
}

export async function runLegacyDataGovernanceObserve(options = {}) {
  const normalized = {
    domain: options.domain || "all",
    limit: parsePositiveInt(options.limit, 500),
    failOn: options.failOn || "blocking",
    maxRepairable: Number.isFinite(options.maxRepairable) ? options.maxRepairable : null,
    output: options.output || DEFAULT_OUTPUT,
    windowDays: parsePositiveInt(options.windowDays, 14),
    minCount: parsePositiveInt(options.minCount, 7),
    now: options.now || new Date().toISOString(),
    append: options.append !== false,
    governanceRunner: options.governanceRunner || runLegacyDataGovernanceCheck,
    readText: options.readText || ((filePath) => readFile(filePath, "utf8")),
    appendText: options.appendText || ((filePath, text) => appendFile(filePath, text)),
    ensureDir: options.ensureDir || ((dir) => mkdir(dir, { recursive: true }))
  };

  const check = await normalized.governanceRunner({
    domain: normalized.domain,
    limit: normalized.limit,
    failOn: normalized.failOn,
    maxRepairable: normalized.maxRepairable,
    exitReadiness: true,
    summaryOnly: true
  });
  const nextRecords = buildObservationRecords(check, { now: normalized.now });
  const existingText = await normalized.readText(normalized.output).catch(() => "");
  const records = parseObservationRecords(existingText).concat(nextRecords);
  let appended = 0;

  if (normalized.append && nextRecords.length) {
    await normalized.ensureDir(path.dirname(normalized.output));
    await normalized.appendText(normalized.output, `${nextRecords.map((record) => JSON.stringify(record)).join("\n")}\n`);
    appended = nextRecords.length;
  }

  const observation = evaluateObservationWindow(records, {
    now: normalized.now,
    windowDays: normalized.windowDays,
    minCount: normalized.minCount
  });
  const readiness = evaluateLegacyGovernance({
    audit: check.audit,
    dryRun: check.backfillDryRun,
    options: {
      domain: check.domain || normalized.domain,
      limit: normalized.limit,
      failOn: normalized.failOn,
      maxRepairable: normalized.maxRepairable,
      exitReadiness: true,
      summaryOnly: true,
      observation
    }
  });

  return {
    ok: check.ok === true && readiness.exitReadiness?.ready === true,
    executionOk: nextRecords.length > 0 && (!normalized.append || appended === nextRecords.length),
    output: normalized.output,
    appended,
    check: summarizeCheck(check),
    observation,
    exitReadiness: readiness.exitReadiness
  };
}

function summarizeCheck(check = {}) {
  return {
    ok: check.ok === true,
    domain: check.domain || "",
    checked: Number(check.checked || 0),
    blockingDebt: Number(check.blockingDebt || 0),
    repairableDebt: Number(check.repairableDebt || 0),
    dryRunChanged: Number(check.dryRunChanged || 0)
  };
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function parseOptionalNonNegativeInt(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runLegacyDataGovernanceObserve(options);
  writeJson(result);
  if (!result.executionOk) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
