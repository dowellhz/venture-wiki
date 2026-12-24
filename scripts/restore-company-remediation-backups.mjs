#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import cliOutput from "../shared/cli-output.js";

const { writeJson, writeStderr } = cliOutput;
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { loadEnvFile } = require("../shared/runtime-config.js");
const { createIngestWorkerRuntimeDeps } = require("./ingest-worker-runtime-deps.js");

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.entryIds.length) throw new Error("At least one --entry-id is required");
  await assertDeploymentVersion(options.expectedCommit);
  await loadEnvFile(path.join(rootDir, ".env"));
  const dataDir = path.join(rootDir, "data");
  const runtime = await createIngestWorkerRuntimeDeps({
    rootDir,
    dataDir,
    stateFile: path.join(dataDir, "state.json"),
    auditFile: path.join(dataDir, "audit-log.jsonl"),
    materialsDir: path.join(dataDir, "materials"),
    readPositiveIntEnv: (_, fallback) => fallback
  });
  try {
    const results = [];
    for (const entryId of options.entryIds) {
      const page = await runtime.postgresWikiStore.listEntryVersions(entryId, { limit: 100 });
      const backup = (page.versions || []).find((version) => version.source === options.source);
      if (!backup) {
        results.push({ ok: false, entryId, error: `Backup source not found: ${options.source}` });
        continue;
      }
      const restored = await runtime.entryVersionApiService.restoreEntryVersion({
        versionId: backup.id,
        actor: options.actor
      });
      results.push(summarizeRestoreResult(restored, {
        entryId,
        backupVersionId: backup.id,
        backupVersionNo: backup.versionNo
      }));
    }
    writeJson({ ok: results.every((item) => item.ok), restored: results.filter((item) => item.ok).length, results });
    if (results.some((item) => !item.ok)) process.exitCode = 1;
  } finally {
    await runtime.postgresWikiStore?.close?.();
  }
}

function parseArgs(argv = []) {
  const result = {
    entryIds: [],
    expectedCommit: "",
    source: "batch_quality_remediation_backup",
    actor: "公司历史版本自动恢复"
  };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1] || "";
    if (key === "--entry-id" && value) result.entryIds.push(value);
    if (key === "--expected-commit" && value) result.expectedCommit = value;
    if (key === "--source" && value) result.source = value;
    if (key === "--actor" && value) result.actor = value;
    if (key.startsWith("--") && value && !value.startsWith("--")) index += 1;
  }
  result.entryIds = Array.from(new Set(result.entryIds.map((item) => String(item || "").trim()).filter(Boolean)));
  return result;
}

async function assertDeploymentVersion(expectedCommit) {
  if (!expectedCommit) return;
  const version = JSON.parse(fs.readFileSync(path.join(rootDir, ".deployment-version.json"), "utf8"));
  if (version.ref !== "main" || version.commit !== expectedCommit) {
    throw new Error(`deployment mismatch: ${version.ref}:${version.commit}; expected main:${expectedCommit}`);
  }
}

function summarizeRestoreResult(restored = {}, backup = {}) {
  return {
    ok: restored?.ok === true,
    entryId: String(restored?.entryId || backup.entryId || "").trim(),
    backupVersionId: String(backup.backupVersionId || "").trim(),
    backupVersionNo: Number(backup.backupVersionNo || 0),
    restoredVersionNo: Number(restored?.restoredVersionNo || 0),
    error: restored?.ok === true ? "" : String(restored?.error || "版本恢复失败")
  };
}

export { parseArgs, summarizeRestoreResult };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exitCode = 1;
  });
}
