#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import { SMOKE_PROFILES, SMOKE_SUITES, VALID_TIERS } from "./smoke-suite-registry.mjs";

const { writeJson, writeStderr, writeStdout } = cliOutput;

export { SMOKE_PROFILES, SMOKE_SUITES, VALID_TIERS } from "./smoke-suite-registry.mjs";

export function readOptions(argv = []) {
  const args = parseArgs(argv);
  const profileOptions = normalizeProfile(args.profile);
  return {
    profile: profileOptions.profile,
    tier: normalizeTier(args.tier || profileOptions.tier || "all"),
    json: Boolean(args.json),
    run: Boolean(args.run),
    strict: Boolean(args.strict || profileOptions.strict),
    implementedOnly: Boolean(args["implemented-only"] || profileOptions.implementedOnly),
    mode: normalizeMode(args.mode || profileOptions.mode || "fast"),
    includeIds: profileOptions.includeIds || [],
    excludeIds: profileOptions.excludeIds || []
  };
}

export function selectSmokeSuites(options = {}) {
  const tiers = expandTier(options.tier || "all");
  return SMOKE_SUITES.map((suite) => selectSuiteCommand(suite, options.mode)).filter((suite) => {
    if (options.includeIds?.length && !options.includeIds.includes(suite.id)) return false;
    if (options.excludeIds?.includes(suite.id)) return false;
    if (!tiers.includes(suite.tier)) return false;
    if (options.implementedOnly && !suite.command) return false;
    return true;
  });
}

export function buildSmokeMatrixReport(options = {}) {
  const suites = selectSmokeSuites(options);
  const byTier = Object.fromEntries(VALID_TIERS.map((tier) => [tier, {
    total: 0,
    implemented: 0,
    planned: 0
  }]));

  for (const suite of suites) {
    const bucket = byTier[suite.tier];
    bucket.total += 1;
    if (suite.command) bucket.implemented += 1;
    else bucket.planned += 1;
  }

  return {
    ok: true,
    profile: options.profile || "",
    tier: options.tier || "all",
    strict: Boolean(options.strict),
    totals: summarizeTotals(byTier),
    byTier,
    suites: suites.map(serializeSuite)
  };
}

export function runSmokeMatrix(options = {}, deps = {}) {
  const suites = selectSmokeSuites(options);
  const runCommand = deps.runCommand || defaultRunCommand;
  const results = [];
  const plannedSuites = suites.filter((suite) => !suite.command);

  if (options.strict && plannedSuites.length > 0) {
    return {
      ...buildSmokeMatrixReport(options),
      ok: false,
      error: `strict mode selected planned smoke suites: ${plannedSuites.map((suite) => suite.id).join(", ")}`,
      results: plannedSuites.map((suite) => ({
        id: suite.id,
        tier: suite.tier,
        status: "planned",
        ok: false
      }))
    };
  }

  for (const suite of suites) {
    if (!suite.command) {
      results.push({
        id: suite.id,
        tier: suite.tier,
        status: "planned",
        ok: true
      });
      continue;
    }

    if (!options.run) {
      results.push({
        id: suite.id,
        tier: suite.tier,
        status: "listed",
        ok: true
      });
      continue;
    }

    const result = runCommand(suite);
    const status = Number.isInteger(result?.status) ? result.status : 1;
    const ok = status === 0;
    results.push({
      id: suite.id,
      tier: suite.tier,
      status: ok ? "passed" : "failed",
      exitCode: status,
      ok
    });
    if (!ok) break;
  }

  return {
    ...buildSmokeMatrixReport(options),
    ok: results.every((result) => result.ok),
    results
  };
}

function defaultRunCommand(suite) {
  const [command, ...args] = suite.command;
  return spawnSync(command, args, {
    stdio: "inherit",
    env: process.env
  });
}

function selectSuiteCommand(suite, mode = "fast") {
  if (mode === "ci") {
    const command = suite.ciCommand || suite.e2eCommand || (suite.mode === "focused" ? null : suite.command);
    return { ...suite, command, mode: "ci", selectedMode: "ci" };
  }
  if (mode !== "e2e") return suite;
  const command = suite.e2eCommand || (suite.mode === "focused" ? null : suite.command);
  return { ...suite, command, mode: "e2e", selectedMode: "e2e" };
}

function normalizeMode(value) {
  const mode = String(value || "fast").trim().toLowerCase();
  if (!["fast", "e2e", "ci"].includes(mode)) throw new Error(`invalid smoke mode: ${value}`);
  return mode;
}

function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      args[key] = true;
      continue;
    }
    args[key] = next;
    index += 1;
  }
  return args;
}

function normalizeTier(value) {
  const tier = String(value || "all").trim().toLowerCase();
  expandTier(tier);
  return tier;
}

function normalizeProfile(value) {
  const profile = String(value || "").trim().toLowerCase();
  if (!profile) return { profile: "" };
  const options = SMOKE_PROFILES[profile];
  if (!options) throw new Error(`invalid smoke profile: ${value}`);
  return { profile, ...options };
}

function expandTier(tier) {
  if (tier === "all") return [...VALID_TIERS];
  const tiers = String(tier || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const invalid = tiers.filter((value) => !VALID_TIERS.includes(value));
  if (invalid.length > 0 || tiers.length === 0) {
    throw new Error(`invalid smoke tier: ${tier}`);
  }
  return tiers;
}

function summarizeTotals(byTier) {
  return Object.values(byTier).reduce((totals, bucket) => {
    totals.total += bucket.total;
    totals.implemented += bucket.implemented;
    totals.planned += bucket.planned;
    return totals;
  }, { total: 0, implemented: 0, planned: 0 });
}

function serializeSuite(suite) {
  return {
    id: suite.id,
    tier: suite.tier,
    area: suite.area,
    status: suite.command ? "implemented" : "planned",
    command: suite.command ? suite.command.join(" ") : "",
    purpose: suite.purpose,
    mode: suite.selectedMode || suite.mode || "e2e"
  };
}

function writeTextReport(report) {
  const profile = report.profile ? ` profile=${report.profile}` : "";
  writeStdout(`smoke matrix:${profile} tier=${report.tier} implemented=${report.totals.implemented}/${report.totals.total} planned=${report.totals.planned}`);
  for (const suite of report.suites) {
    const command = suite.command ? ` | ${suite.command}` : "";
    writeStdout(`- ${suite.tier.toUpperCase()} ${suite.id} [${suite.status}] ${suite.purpose}${command}`);
  }
  if (report.results?.length) {
    writeStdout("results:");
    for (const result of report.results) {
      writeStdout(`- ${result.tier.toUpperCase()} ${result.id}: ${result.status}`);
    }
  }
}

function main() {
  try {
    const options = readOptions(process.argv.slice(2));
    const report = options.run ? runSmokeMatrix(options) : buildSmokeMatrixReport(options);
    if (options.json) writeJson(report);
    else writeTextReport(report);
    if (!report.ok) {
      if (report.error) writeStderr(report.error);
      process.exitCode = 1;
    }
  } catch (error) {
    writeStderr(error?.message || error);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
