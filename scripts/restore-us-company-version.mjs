#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { loadEnvFile } = require("../shared/runtime-config.js");
const {
  createPostgresUsCompanyVersionRestoreDataAccess
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { createUsCompanyVersionRestoreService } = require("../us-company/version-restore-service.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");
const { writeJson, writeStderr } = cliOutput;

function parseArgs(argv = []) {
  const options = { execute: false, expectedCommit: "", companyId: "", versionId: "", actor: "system" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--company-id") options.companyId = String(argv[++index] || "").trim();
    else if (arg === "--version-id") options.versionId = String(argv[++index] || "").trim();
    else if (arg === "--actor") options.actor = String(argv[++index] || "").trim() || options.actor;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (!options.execute) throw new Error("--execute is required");
  if (!options.companyId || !options.versionId) throw new Error("--company-id and --version-id are required");
  const guard = verifyDeploymentWriteTarget({ rootDir, expectedCommit: options.expectedCommit });
  if (!guard.ok) throw new Error(guard.error);
  await loadEnvFile(path.join(rootDir, ".env"));
  const store = createPostgresUsCompanyVersionRestoreDataAccess({});
  try {
    const result = await createUsCompanyVersionRestoreService({ store }).restore({
      companyId: options.companyId,
      versionId: options.versionId,
      actor: options.actor,
      reason: "恢复定点投资分析前版本"
    });
    writeJson(result);
    if (!result.ok) process.exitCode = 1;
  } finally {
    await store.close?.();
  }
}

main().catch((error) => {
  writeStderr(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});

export { main, parseArgs };
