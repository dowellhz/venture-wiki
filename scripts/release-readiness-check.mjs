#!/usr/bin/env node

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import runtimeConfig from "../shared/runtime-config.js";

const { writeJson, writeStderr, writeStdout } = cliOutput;
const { loadEnvFile } = runtimeConfig;
const currentFile = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(currentFile), "..");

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
    syntax: args["skip-syntax"] !== "1",
    lint: args["skip-lint"] !== "1",
    unit: args["skip-unit"] !== "1",
    fullTests: args["full-tests"] === "1" || env.WIKI_RELEASE_FULL_TESTS === "1",
    dataConsistencyRisk: args["data-consistency-risk"] === "1" || env.WIKI_RELEASE_DATA_CONSISTENCY_RISK === "1",
    dataConsistencyRiskBaseRef: String(args["data-consistency-risk-base-ref"] || env.DATA_CONSISTENCY_RISK_BASE_REF || "origin/main").trim(),
    smoke: args.smoke === "1" || env.WIKI_RELEASE_SMOKE === "1",
    smokeTier: String(args["smoke-tier"] || env.WIKI_RELEASE_SMOKE_TIER || "p0").trim(),
    smokeMode: normalizeSmokeMode(args["smoke-mode"] || env.WIKI_RELEASE_SMOKE_MODE || "fast"),
    legacyGovernance: args["legacy-governance"] === "1" || env.WIKI_RELEASE_LEGACY_GOVERNANCE === "1",
    smokeUrl: String(args.url || env.WIKI_SMOKE_URL || "").trim(),
    smokePassword: String(args.password || env.WIKI_SMOKE_PASSWORD || "").trim(),
    smokeUsername: String(args.username || env.WIKI_SMOKE_USERNAME || "").trim(),
    smokeEnvFile: String(args["smoke-env-file"] || env.WIKI_SMOKE_ENV_FILE || path.join(repoRoot, ".env.smoke.local")).trim(),
    allowSmokeWithoutPassword: args["allow-smoke-without-password"] === "1" || env.WIKI_RELEASE_ALLOW_SMOKE_WITHOUT_PASSWORD === "1",
    legacyDomain: String(args["legacy-domain"] || env.LEGACY_DATA_GOVERNANCE_DOMAIN || "all"),
    legacyMaxRepairable: String(args["legacy-max-repairable"] || env.LEGACY_DATA_GOVERNANCE_MAX_REPAIRABLE || "").trim(),
    json: args.json === "1" || env.WIKI_RELEASE_READINESS_JSON === "1"
  };
}

export function buildReleaseReadinessSteps(options = {}) {
  const steps = [];
  if (options.syntax) steps.push(commandStep("syntax", ["npm", ["run", "check:syntax"]]));
  if (options.lint) steps.push(commandStep("lint", ["npm", ["run", "lint"]]));
  if (options.unit) steps.push(commandStep("unit", ["npm", ["run", options.fullTests ? "test:full" : "test:fast"]]));
  if (options.dataConsistencyRisk) {
    steps.push(commandStep("data-consistency-risk", [
      process.execPath,
      [
        "scripts/data-consistency-risk-gate.mjs",
        "--run-tests",
        "--summary-only",
        "--base-ref",
        options.dataConsistencyRiskBaseRef || "origin/main"
      ]
    ]));
  }
  if (options.smoke) {
    const smokeTier = options.smokeTier || "p0";
    const smokeMode = options.smokeMode || "fast";
    steps.push(commandStep(`smoke:${smokeTier}`, [
      process.execPath,
      ["scripts/smoke-suite-matrix.mjs", "--tier", smokeTier, "--mode", smokeMode, "--run", "--strict", "--implemented-only"]
    ], buildSmokeEnv(options)));
  }
  if (options.legacyGovernance) {
    const args = ["scripts/legacy-data-governance-check.mjs", "--domain", options.legacyDomain || "all", "--summary-only"];
    if (options.legacyMaxRepairable) args.push("--max-repairable", options.legacyMaxRepairable);
    steps.push(commandStep("legacy-governance", [process.execPath, args]));
  }
  return steps;
}

function normalizeSmokeMode(value) {
  const mode = String(value || "fast").trim().toLowerCase();
  if (!["fast", "e2e", "ci"].includes(mode)) throw new Error(`invalid smoke mode: ${value}`);
  return mode;
}

export async function runReleaseReadiness(options = {}) {
  const preparedOptions = await prepareReleaseReadinessOptions(options);
  const runCommand = options.runCommand || defaultRunCommand;
  const validationErrors = validateReleaseReadinessOptions(preparedOptions);
  if (validationErrors.length) {
    for (const error of validationErrors) writeStderr(error);
    return {
      ok: false,
      steps: validationErrors.map((error) => ({
        name: "smoke-config",
        ok: false,
        status: 1,
        durationMs: 0,
        error
      }))
    };
  }
  const steps = buildReleaseReadinessSteps(preparedOptions);
  const results = [];
  for (const step of steps) {
    const startedAt = Date.now();
    writeStdout(`-> ${step.name}`);
    const result = await runCommand(step);
    results.push({
      name: step.name,
      ok: result.status === 0,
      status: result.status,
      durationMs: Date.now() - startedAt
    });
    if (result.status !== 0) break;
  }
  return {
    ok: results.length === steps.length && results.every((item) => item.ok),
    steps: results
  };
}

async function prepareReleaseReadinessOptions(options = {}) {
  if (options.smoke && options.smokeEnvFile) {
    await loadEnvFile(options.smokeEnvFile);
  }
  return {
    ...options,
    smokeUrl: String(options.smokeUrl || process.env.WIKI_SMOKE_URL || "").trim(),
    smokeUsername: String(options.smokeUsername || process.env.WIKI_SMOKE_USERNAME || "admin").trim(),
    smokePassword: String(options.smokePassword || process.env.WIKI_SMOKE_PASSWORD || "").trim()
  };
}

export function validateReleaseReadinessOptions(options = {}) {
  const errors = [];
  if (options.smoke && !options.allowSmokeWithoutPassword && !String(options.smokePassword || "").trim()) {
    errors.push("WIKI_SMOKE_PASSWORD or --password is required when --smoke is enabled.");
  }
  return errors;
}

function commandStep(name, commandSpec, env = {}) {
  const [command, args] = commandSpec;
  return { name, command, args, env };
}

function buildSmokeEnv(options = {}) {
  const env = {};
  if (options.smokeUrl) env.WIKI_SMOKE_URL = options.smokeUrl;
  if (options.smokeUsername) env.WIKI_SMOKE_USERNAME = options.smokeUsername;
  if (options.smokePassword) env.WIKI_SMOKE_PASSWORD = options.smokePassword;
  return env;
}

function defaultRunCommand(step) {
  return new Promise((resolve) => {
    const child = spawn(step.command, step.args, {
      cwd: process.cwd(),
      env: { ...process.env, ...(step.env || {}) },
      stdio: "inherit"
    });
    child.once("error", (error) => {
      writeStderr(error.stack || error.message || String(error));
      resolve({ status: 1 });
    });
    child.once("exit", (code, signal) => {
      if (signal) writeStderr(`${step.name} terminated by ${signal}`);
      resolve({ status: Number.isInteger(code) ? code : 1 });
    });
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runReleaseReadiness(options);
  if (options.json) writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
