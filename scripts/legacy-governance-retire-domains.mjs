#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import { runLegacyGovernanceRetirementReport } from "./legacy-governance-retirement-report.mjs";

const { writeJson, writeStderr } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_MANIFEST_FILE = path.join(repoRoot, "shared/legacy-data-governance-manifest.js");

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
    manifestFile: String(args.manifest || env.LEGACY_DATA_GOVERNANCE_MANIFEST_FILE || DEFAULT_MANIFEST_FILE).trim(),
    observationFile: String(args["observation-file"] || env.LEGACY_DATA_GOVERNANCE_OBSERVATION_FILE || "").trim(),
    observationWindowDays: parsePositiveInt(args["observation-window-days"] || env.LEGACY_DATA_GOVERNANCE_WINDOW_DAYS, 14),
    observationMinCount: parsePositiveInt(args["observation-min-count"] || env.LEGACY_DATA_GOVERNANCE_MIN_COUNT, 7),
    observationNow: String(args["observation-now"] || env.LEGACY_DATA_GOVERNANCE_OBSERVATION_NOW || "").trim(),
    apply: args.apply === "1" || args.apply === true,
    allowPartial: args["allow-partial"] === "1" || args["allow-partial"] === true
  };
}

export async function runLegacyGovernanceRetireDomains(options = {}) {
  const report = options.report || await runLegacyGovernanceRetirementReport({
    domain: options.domain || "all",
    observationFile: options.observationFile || undefined,
    observationWindowDays: options.observationWindowDays || 14,
    observationMinCount: options.observationMinCount || 7,
    observationNow: options.observationNow || ""
  });
  const plan = buildRetirementPlan(report, {
    requestedDomain: options.domain || "all",
    allowPartial: options.allowPartial === true
  });
  if (!plan.ok || !options.apply) {
    return {
      ...plan,
      applied: false,
      manifestFile: options.manifestFile || DEFAULT_MANIFEST_FILE
    };
  }
  const manifestFile = options.manifestFile || DEFAULT_MANIFEST_FILE;
  const readText = options.readText || ((filePath) => readFile(filePath, "utf8"));
  const writeText = options.writeText || ((filePath, text) => writeFile(filePath, text));
  const before = await readText(manifestFile);
  const after = applyRetirementsToManifestText(before, plan.domains);
  await writeText(manifestFile, after);
  return {
    ...plan,
    applied: true,
    manifestFile,
    changed: before !== after
  };
}

export function buildRetirementPlan(report = {}, options = {}) {
  const requestedDomain = options.requestedDomain || "all";
  const readyDomains = new Set(report.readyToRetire || []);
  const selectedDomains = requestedDomain === "all"
    ? Array.from(readyDomains)
    : [requestedDomain].filter((domain) => readyDomains.has(domain));
  const requestedBlocked = requestedDomain === "all"
    ? report.blocked || []
    : (report.blocked || []).filter((item) => item.domain === requestedDomain);
  const blockers = [];
  if (!selectedDomains.length) blockers.push("no domains are ready to retire");
  if (requestedBlocked.length && options.allowPartial !== true) {
    blockers.push(`blocked domains remain: ${requestedBlocked.map((item) => item.domain).join(", ")}`);
  }
  return {
    ok: blockers.length === 0,
    domains: selectedDomains,
    blockers,
    blocked: requestedBlocked
  };
}

export function applyRetirementsToManifestText(text = "", domains = []) {
  let next = String(text || "");
  for (const domain of domains) {
    next = replaceDomainManifestBlock(next, domain);
  }
  return next;
}

function replaceDomainManifestBlock(text, domain) {
  const marker = `"${domain}": Object.freeze({`;
  const start = text.indexOf(marker);
  if (start < 0) throw new Error(`domain not found in manifest: ${domain}`);
  const end = findDomainBlockEnd(text, start + marker.length);
  const before = text.slice(0, start);
  const block = text.slice(start, end);
  const after = text.slice(end);
  const retiredBlock = block
    .replace(/lifecycleStatus:\s*LIFECYCLE_STATUSES\.[A-Z_]+,/, "lifecycleStatus: LIFECYCLE_STATUSES.RETIRED,")
    .replace(/allowApply:\s*true,/, "allowApply: false,");
  if (retiredBlock === block) throw new Error(`domain block did not contain retirement fields: ${domain}`);
  return `${before}${retiredBlock}${after}`;
}

function findDomainBlockEnd(text, index) {
  let depth = 1;
  for (let position = index; position < text.length; position += 1) {
    const char = text[position];
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    if (depth === 0) {
      const close = text.indexOf("),", position);
      if (close < 0) throw new Error("domain manifest block close not found");
      return close + 2;
    }
  }
  throw new Error("domain manifest block end not found");
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runLegacyGovernanceRetireDomains(options);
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
