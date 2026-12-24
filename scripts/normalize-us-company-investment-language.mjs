#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadEnvFile } = require("../shared/runtime-config.js");
const {
  createPostgresRepairBackfillDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createUsCompanyInvestmentAnalysisLanguageRemediationService
} = require("../us-company/investment-analysis-language-remediation-service.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");
const { writeJson, writeStderr } = cliOutput;

function parseArgs(argv = []) {
  const options = { execute: false, expectedCommit: "", since: "", actor: "system" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--since") options.since = String(argv[++index] || "").trim();
    else if (arg === "--actor") options.actor = String(argv[++index] || "").trim() || options.actor;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(Date.parse(options.since))) throw new Error("valid --since timestamp required");
  return options;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({ rootDir, expectedCommit: options.expectedCommit });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.join(rootDir, ".env"));
  const store = createPostgresRepairBackfillDataAccess({});
  try {
    const result = await createUsCompanyInvestmentAnalysisLanguageRemediationService({ store }).run(options);
    writeJson(result);
    if (!result.ok) process.exitCode = 1;
  } finally {
    await store.close?.();
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}

export { main, parseArgs };
