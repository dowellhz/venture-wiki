#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import legacyGovernanceManifest from "../shared/legacy-data-governance-manifest.js";
import { runLegacyDataGovernanceCheck } from "./legacy-data-governance-check.mjs";

const { writeJson, writeStderr } = cliOutput;
const { LIFECYCLE_STATUSES } = legacyGovernanceManifest;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OBSERVATION_FILE = path.join(repoRoot, "data/legacy-governance-observations.jsonl");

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
    observationFile: String(args["observation-file"] || env.LEGACY_DATA_GOVERNANCE_OBSERVATION_FILE || DEFAULT_OBSERVATION_FILE).trim(),
    observationWindowDays: parsePositiveInt(args["observation-window-days"] || env.LEGACY_DATA_GOVERNANCE_WINDOW_DAYS, 14),
    observationMinCount: parsePositiveInt(args["observation-min-count"] || env.LEGACY_DATA_GOVERNANCE_MIN_COUNT, 7),
    observationNow: String(args["observation-now"] || env.LEGACY_DATA_GOVERNANCE_OBSERVATION_NOW || "").trim(),
    failOnBlocked: args["fail-on-blocked"] === "1" || env.LEGACY_DATA_GOVERNANCE_RETIRE_FAIL_ON_BLOCKED === "1",
    json: args.json === "1" || args.json === true
  };
}

export async function runLegacyGovernanceRetirementReport(options = {}) {
  const check = await runLegacyDataGovernanceCheck({
    domain: options.domain || "all",
    exitReadiness: true,
    summaryOnly: true,
    observationFile: options.observationFile || DEFAULT_OBSERVATION_FILE,
    observationWindowDays: options.observationWindowDays || 14,
    observationMinCount: options.observationMinCount || 7,
    observationNow: options.observationNow || ""
  });
  return buildRetirementReport(check);
}

export function buildRetirementReport(check = {}) {
  const domains = (check.exitReadiness?.domains || []).map((item) => {
    const lifecycleStatus = item.lifecycleStatus || "unknown";
    const readyToRetire = item.exitReady === true
      && (lifecycleStatus === LIFECYCLE_STATUSES.OBSERVING || lifecycleStatus === LIFECYCLE_STATUSES.READY_TO_RETIRE);
    return {
      domain: item.domain,
      lifecycleStatus,
      readyToRetire,
      alreadyRetired: lifecycleStatus === LIFECYCLE_STATUSES.RETIRED,
      missingGates: item.missingGates || [],
      metrics: item.metrics || {}
    };
  });
  const readyToRetire = domains.filter((item) => item.readyToRetire).map((item) => item.domain);
  const blocked = domains.filter((item) => !item.readyToRetire && !item.alreadyRetired);
  return {
    ok: check.ok === true,
    ready: blocked.length === 0,
    readyToRetire,
    blocked: blocked.map((item) => ({
      domain: item.domain,
      lifecycleStatus: item.lifecycleStatus,
      missingGates: item.missingGates,
      metrics: item.metrics
    })),
    alreadyRetired: domains.filter((item) => item.alreadyRetired).map((item) => item.domain),
    domains
  };
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const report = await runLegacyGovernanceRetirementReport(options);
  writeJson(report);
  if (options.failOnBlocked && report.blocked.length) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
