#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStderr } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const FOCUSED_SMOKE_GATES = Object.freeze({
  "entry-edit-version-journey": Object.freeze([
    "tests/entry-version-api-service.test.js",
    "tests/entry-version-service.test.js",
    "tests/app-inline-entry-editor-controller.test.js",
    "tests/rich-text-editor-controller.test.js"
  ]),
  "qa-entry-question-journey": Object.freeze([
    "tests/qa-service-entry.test.js",
    "tests/qa-service-agentic.test.js",
    "tests/qa-controller.test.js",
    "tests/qa-view-model.test.js"
  ]),
  "wiki-lint-remediation-journey": Object.freeze([
    "tests/wiki-lint-remediation-service.test.js",
    "tests/wiki-lint-remediation-prepare-service.test.js",
    "tests/wiki-lint-remediation-target-apply-service.test.js",
    "tests/wiki-lint-service-remediation.test.js"
  ]),
  "entry-pdf-download-journey": Object.freeze([
    "tests/entry-pdf-download-smoke.test.js",
    "tests/api-entry-routes.test.js",
    "tests/entry-pdf-service.test.js"
  ]),
  "financing-radar-worker-flow": Object.freeze([
    "tests/financing-radar-flow-smoke.test.js",
    "tests/financing-radar-worker-runtime.test.js",
    "tests/financing-radar-worker-refactor.test.js"
  ]),
  "weekly-financing-digest-flow": Object.freeze([
    "tests/weekly-financing-digest-flow-smoke.test.js",
    "tests/weekly-financing-digest-helpers.test.js",
    "tests/weekly-financing-brief-publish-service.test.js",
    "tests/weekly-financing-service.test.js"
  ]),
  "feishu-webhook-question-flow": Object.freeze([
    "tests/feishu-connector-qa.test.js",
    "tests/feishu-connector-commands-company.test.js",
    "tests/feishu-connector-context-list-selection.test.js"
  ])
});

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    gate: String(args.gate || env.WIKI_SMOKE_FOCUSED_GATE || "").trim(),
    json: args.json === "1" || args.json === true,
    testFiles: normalizeTestFiles(args.test || args.tests || "")
  };
}

export function runFocusedSmokeGate(options = {}, deps = {}) {
  const gate = String(options.gate || "").trim();
  const defaultFiles = FOCUSED_SMOKE_GATES[gate] || [];
  const testFiles = Array.isArray(options.testFiles) && options.testFiles.length ? options.testFiles : [...defaultFiles];
  if (!gate || !testFiles.length) {
    return {
      ok: false,
      exitCode: 1,
      gate,
      command: "",
      testFiles,
      error: `unknown focused smoke gate: ${gate || "(empty)"}`
    };
  }
  const command = ["node", "--test", ...testFiles];
  const result = (deps.runCommand || defaultRunCommand)(command, { cwd: repoRoot });
  const exitCode = Number.isInteger(result?.status) ? result.status : 1;
  return {
    ok: exitCode === 0,
    exitCode,
    gate,
    command: command.join(" "),
    testFiles
  };
}

function defaultRunCommand(command, options = {}) {
  const [binary, ...args] = command;
  return spawnSync(binary, args, {
    cwd: options.cwd || repoRoot,
    stdio: "inherit",
    env: process.env
  });
}

function normalizeTestFiles(value) {
  if (!value) return [];
  const values = Array.isArray(value) ? value : String(value).split(",");
  return values.map((item) => String(item || "").trim()).filter(Boolean);
}

function parseArgs(argv = []) {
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

function main() {
  const options = readOptions(process.argv.slice(2), process.env);
  const result = runFocusedSmokeGate(options);
  writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  try {
    main();
  } catch (error) {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  }
}
