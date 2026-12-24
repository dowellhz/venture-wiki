#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStderr } = cliOutput;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const INGEST_DRAFT_PUBLISH_TEST_FILES = Object.freeze([
  "tests/ingest-materials.test.js",
  "tests/ingest-persistence.test.js",
  "tests/entry-workflow-approval.test.js",
  "tests/entry-workflow-approval-repository.test.js",
  "tests/entry-workflow-approval-guards.test.js"
]);

export function readOptions(argv = [], env = process.env) {
  const args = parseArgs(argv);
  return {
    json: args.json === "1" || args.json === true,
    testFiles: normalizeTestFiles(args.test || args.tests || env.WIKI_SMOKE_INGEST_TESTS)
  };
}

export function runIngestDraftPublishGate(options = {}, deps = {}) {
  const testFiles = Array.isArray(options.testFiles) && options.testFiles.length
    ? options.testFiles
    : [...INGEST_DRAFT_PUBLISH_TEST_FILES];
  const runCommand = deps.runCommand || defaultRunCommand;
  const command = ["node", "--test", ...testFiles];
  const result = runCommand(command, { cwd: repoRoot });
  const exitCode = Number.isInteger(result?.status) ? result.status : 1;
  return {
    ok: exitCode === 0,
    exitCode,
    command: command.join(" "),
    testFiles,
    coverage: {
      materialIngest: testFiles.some((file) => file.includes("ingest-materials")),
      draftPersistence: testFiles.some((file) => file.includes("ingest-persistence")),
      draftApproval: testFiles.some((file) => file.includes("entry-workflow-approval.test")),
      repositoryApproval: testFiles.some((file) => file.includes("entry-workflow-approval-repository")),
      sourceBinding: testFiles.some((file) => file.includes("entry-workflow-approval-guards"))
    }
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
  if (!value) return [...INGEST_DRAFT_PUBLISH_TEST_FILES];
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
  const result = runIngestDraftPublishGate(options);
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
