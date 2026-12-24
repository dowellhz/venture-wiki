#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { writeJson, writeStderr } = cliOutput;
const { loadEnvFile, getMaterialArchiveLimits } = require("../shared/runtime-config.js");
const {
  createPostgresMaterialArchiveUpgradeRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const { stableHash } = require("../storage/postgres/postgres-wiki-utils.js");
const {
  createPostgresMaterialArchiveIntegrityUpgradeStore
} = require("../storage/postgres/content/postgres-material-archive-integrity-upgrade-store.js");
const {
  createMaterialArchiveIntegrityUpgrade
} = require("../ingest/material/material-archive-integrity-upgrade.js");
const {
  createMaterialArchiveIntegrityUpgradeMaintenance
} = require("../ingest/material/material-archive-integrity-upgrade-maintenance.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

export function parseArgs(argv = []) {
  const options = { execute: false, expectedCommit: "", afterId: "", limit: 100,
    maxBytes: 256 * 1024 * 1024, maxDurationMs: 5 * 60 * 1000 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--after-id") options.afterId = String(argv[++index] || "").trim();
    else if (arg === "--limit") options.limit = Number(argv[++index]);
    else if (arg === "--max-bytes-mib") options.maxBytes = Number(argv[++index]) * 1024 * 1024;
    else if (arg === "--max-duration-seconds") options.maxDurationMs = Number(argv[++index]) * 1000;
    else throw new Error(`未知参数：${arg}`);
  }
  if (options.execute && !/^[a-f0-9]{40}$/i.test(options.expectedCommit)) {
    throw new Error("--execute requires an exact --expected-commit");
  }
  if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 200) {
    throw new Error("--limit must be an integer from 1 to 200");
  }
  if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1 || options.maxBytes > 1024 * 1024 * 1024) {
    throw new Error("--max-bytes-mib must resolve to 1 byte through 1 GiB");
  }
  if (!Number.isSafeInteger(options.maxDurationMs) || options.maxDurationMs < 1000 || options.maxDurationMs > 60 * 60 * 1000) {
    throw new Error("--max-duration-seconds must resolve to 1 through 3600 seconds");
  }
  return options;
}

export async function run(options, dependencies = {}) {
  if (options.execute) {
    const guard = (dependencies.verifyDeploymentWriteTarget || verifyDeploymentWriteTarget)({
      rootDir: dependencies.rootDir || rootDir, expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  const runtimeStorage = dependencies.runtimeStorage || (!dependencies.store
    ? createPostgresMaterialArchiveUpgradeRuntimeStorage({ appendAuditEvent: async () => {} })
    : null);
  const store = dependencies.store || runtimeStorage.dataAccess;
  if (!store.isEnabled?.()) throw new Error("DATABASE_URL 未配置");
  try {
    await store.ensureSchema?.();
    const repository = dependencies.repository || runtimeStorage?.repository
      || createPostgresMaterialArchiveIntegrityUpgradeStore({ withClient: store.withClient, stableHash });
    const upgrader = dependencies.upgrader || createMaterialArchiveIntegrityUpgrade({
      limits: getMaterialArchiveLimits()
    });
    return createMaterialArchiveIntegrityUpgradeMaintenance({ repository, upgrader }).run(options);
  } finally {
    if (!dependencies.store && !dependencies.runtimeStorage) await store.close?.().catch(() => {});
  }
}

async function main() {
  await loadEnvFile(path.join(rootDir, ".env"));
  const result = await run(parseArgs(process.argv.slice(2)));
  writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    writeStderr(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}
