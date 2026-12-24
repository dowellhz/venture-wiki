#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import { runDataConsistencyRiskCheck } from "./data-consistency-risk-check.mjs";

const { writeJson, writeStderr, writeStdout } = cliOutput;

export function parseArgs(argv = [], env = process.env) {
  const files = [];
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--file") {
      const next = argv[index + 1];
      if (next && !next.startsWith("--")) {
        files.push(next);
        index += 1;
      }
      continue;
    }
    if (!arg.startsWith("--")) {
      files.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[key] = "1";
    else {
      args[key] = next;
      index += 1;
    }
  }
  if (env.DATA_CONSISTENCY_RISK_FILES) {
    files.push(...String(env.DATA_CONSISTENCY_RISK_FILES).split(","));
  }
  return {
    files: normalizeFiles(files),
    baseRef: String(args["base-ref"] || env.DATA_CONSISTENCY_RISK_BASE_REF || "origin/main").trim(),
    includeHead: args["include-head"] !== "0" && env.DATA_CONSISTENCY_RISK_INCLUDE_HEAD !== "0",
    runTests: args["run-tests"] === "1" || args["run-tests"] === true || env.DATA_CONSISTENCY_RISK_RUN_TESTS === "1",
    failOnRisk: args["fail-on-risk"] === "1" || args["fail-on-risk"] === true || env.DATA_CONSISTENCY_RISK_FAIL === "1",
    json: args.json === "1" || args.json === true,
    summaryOnly: args["summary-only"] === "1" || args["summary-only"] === true
  };
}

export async function runDataConsistencyRiskGate(options = {}) {
  const runCommand = options.runCommand || defaultRunCommand;
  const files = options.files?.length ? normalizeFiles(options.files) : collectChangedFiles({
    baseRef: options.baseRef,
    includeHead: options.includeHead,
    runCommand
  });
  const check = runDataConsistencyRiskCheck({ files, failOnRisk: false });
  const requiredTests = collectRequiredTests(check.risks);
  const tests = options.runTests && requiredTests.length
    ? await runFocusedTests(requiredTests, runCommand)
    : {
        ran: false,
        ok: true,
        status: 0,
        requiredTests
      };
  const riskAccepted = !check.requiresReview || options.runTests || !options.failOnRisk;
  return {
    ok: check.manifestOk && riskAccepted && tests.ok,
    manifestOk: check.manifestOk,
    manifestErrors: check.manifestErrors,
    checkedFiles: check.checkedFiles,
    files,
    requiresReview: check.requiresReview,
    riskCount: check.riskCount,
    risks: check.risks,
    tests
  };
}

export function collectChangedFiles(options = {}) {
  const runCommand = options.runCommand || defaultRunCommand;
  const files = [];
  if (options.baseRef) {
    files.push(...gitLines(runCommand, ["diff", "--name-only", "--diff-filter=ACMRTUXB", `${options.baseRef}...HEAD`]));
  }
  files.push(...gitLines(runCommand, ["diff", "--name-only", "--diff-filter=ACMRTUXB"]));
  files.push(...gitLines(runCommand, ["diff", "--cached", "--name-only", "--diff-filter=ACMRTUXB"]));
  if (options.includeHead !== false) {
    files.push(...gitLines(runCommand, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]));
  }
  return normalizeFiles(files);
}

export function collectRequiredTests(risks = []) {
  return normalizeFiles((risks || []).flatMap((risk) => risk.requiredTests || []));
}

async function runFocusedTests(requiredTests, runCommand) {
  const result = await runCommand({
    name: "data-consistency-risk-tests",
    command: process.execPath,
    args: ["--test", ...requiredTests],
    env: {}
  });
  return {
    ran: true,
    ok: result.status === 0,
    status: result.status,
    requiredTests
  };
}

function gitLines(runCommand, args) {
  const result = runCommand({
    name: `git ${args[0]}`,
    command: "git",
    args,
    env: {},
    capture: true
  });
  if (result.status !== 0) return [];
  return String(result.stdout || "").split(/\r?\n/);
}

function normalizeFiles(files = []) {
  return Array.from(new Set((files || [])
    .map((file) => String(file || "").trim().replaceAll("\\", "/").replace(/^\.\//, ""))
    .filter(Boolean)));
}

function defaultRunCommand(step) {
  const result = spawnSync(step.command, step.args, {
    cwd: process.cwd(),
    env: { ...process.env, ...(step.env || {}) },
    encoding: step.capture ? "utf8" : undefined,
    stdio: step.capture ? ["ignore", "pipe", "pipe"] : "inherit"
  });
  if (result.error) {
    if (!step.capture) writeStderr(result.error.stack || result.error.message || String(result.error));
    return { status: 1, stdout: "", stderr: result.error.message || String(result.error) };
  }
  return {
    status: result.status || 0,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
}

function formatText(result = {}) {
  if (result.manifestOk === false) {
    return `Data consistency risk manifest is invalid:\n${(result.manifestErrors || []).join("\n")}`;
  }
  if (!result.riskCount) return "No data consistency high-risk areas matched.";
  const lines = ["Data consistency high-risk areas matched:"];
  for (const risk of result.risks || []) {
    lines.push(`- ${risk.id}: ${risk.matchedFiles.join(", ")}`);
    lines.push(`  required tests: ${risk.requiredTests.join(", ")}`);
    if (risk.auditCommands?.length) lines.push(`  audit commands: ${risk.auditCommands.join(" && ")}`);
  }
  if (result.tests?.ran) {
    lines.push(`Focused risk tests: ${result.tests.ok ? "passed" : "failed"}`);
  } else if (result.tests?.requiredTests?.length) {
    lines.push(`Focused risk tests not run: ${result.tests.requiredTests.join(", ")}`);
  }
  return lines.join("\n");
}

function summarize(result = {}) {
  return {
    ok: result.ok,
    manifestOk: result.manifestOk,
    manifestErrors: result.manifestErrors,
    checkedFiles: result.checkedFiles,
    requiresReview: result.requiresReview,
    riskCount: result.riskCount,
    tests: result.tests,
    risks: (result.risks || []).map((risk) => ({
      id: risk.id,
      matchedFiles: risk.matchedFiles,
      requiredTests: risk.requiredTests
    }))
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runDataConsistencyRiskGate(options);
  const output = options.summaryOnly ? summarize(result) : result;
  if (options.json) writeJson(output);
  else writeStdout(`${formatText(output)}\n`);
  if (!result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
