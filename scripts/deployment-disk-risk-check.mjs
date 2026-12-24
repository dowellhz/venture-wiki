#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import retentionConfigModule from "../shared/runtime-config/operations-retention-config.js";
import riskModule from "../ops/deployment-disk-risk.js";
import diskReaderModule from "../ops/disk-usage-reader.js";
import cliOutput from "../shared/cli-output.js";

const { getOperationsRetentionConfig } = retentionConfigModule;
const { evaluateDeploymentDiskRisk } = riskModule;
const { createDiskUsageReader } = diskReaderModule;
const { writeJson, writeStderr } = cliOutput;

export function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (!value.startsWith("--")) continue;
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[value.slice(2)] = "1";
    else {
      args[value.slice(2)] = next;
      index += 1;
    }
  }
  return args;
}

export async function checkDeploymentDiskRisk(options = {}) {
  const projectDir = path.resolve(options.projectDir || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const config = options.config || getOperationsRetentionConfig().disk;
  const reader = options.reader || createDiskUsageReader({
    rootDir: options.rootDir || "/",
    deployDir: path.join(projectDir, "backups", "deploy"),
    stateFile: path.join(projectDir, "data", "state.json")
  });
  const snapshot = await reader.read({
    backupRequired: options.backupRequired !== false,
    minBackupEstimateBytes: config.minBackupEstimateBytes
  });
  return evaluateDeploymentDiskRisk(snapshot, config);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await checkDeploymentDiskRisk({
    projectDir: args["project-dir"],
    rootDir: args.root,
    backupRequired: args["backup-required"] !== "0"
  });
  writeJson(result);
  if (result.ok !== true) process.exitCode = 1;
  else if (result.blocked) process.exitCode = 2;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
