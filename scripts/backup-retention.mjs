#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import envStoreModule from "../shared/runtime-config/env-store.js";
import retentionConfigModule from "../shared/runtime-config/operations-retention-config.js";
import loggerModule from "../shared/logger.js";
import cliOutput from "../shared/cli-output.js";
import retentionServiceModule from "../ops/backup-retention-service.js";
import repositoryModule from "../ops/filesystem-backup-artifact-repository.js";
import verifierModule from "../ops/backup-restore-point-verifier.js";
import lockModule from "../ops/operation-lock-adapter.js";

const { loadEnvFile } = envStoreModule;
const { getOperationsRetentionConfig } = retentionConfigModule;
const { createLogger } = loggerModule;
const { writeJson, writeStderr } = cliOutput;
const { createBackupRetentionService } = retentionServiceModule;
const { createFilesystemBackupArtifactRepository } = repositoryModule;
const { createBackupRestorePointVerifier } = verifierModule;
const { createBorrowedOperationLockAdapter, createOperationLockAdapter } = lockModule;

export function parseArgs(argv = []) {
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

export async function runBackupRetention(options = {}) {
  const projectDir = path.resolve(options.projectDir || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  await (options.loadEnvFile || loadEnvFile)(path.join(projectDir, ".env"));
  const config = options.config || getOperationsRetentionConfig();
  const mode = options.mode || (options.useConfiguredMode === true ? config.backup.mode : "dry-run");
  if (!["off", "dry-run", "apply"].includes(mode)) throw new Error(`unsupported backup retention mode: ${mode}`);
  if (mode === "off") return { ok: true, skipped: true, reason: "backup_retention_off" };
  const writeLog = (...values) => writeStderr(...values.map(formatLogValue));
  const sink = {
    debug: writeLog,
    info: writeLog,
    warn: writeLog,
    error: writeLog
  };
  const logger = options.logger || createLogger({ name: "backup-retention", sink });
  const service = createBackupRetentionService({
    repository: options.repository || createFilesystemBackupArtifactRepository({
      deployDir: path.join(projectDir, "backups", "deploy")
    }),
    verifier: options.verifier || createBackupRestorePointVerifier({ projectDir }),
    lock: options.lock || createRetentionLock({
      projectDir,
      operationLockToken: options.operationLockToken
    }),
    logger,
    audit: options.audit || { record: async (type, detail) => logger.info(type, detail) },
    now: options.now
  });
  return service.run({
    apply: mode === "apply",
    policy: config.backup,
    limits: config.backup
  });
}

function createRetentionLock({ projectDir, operationLockToken = "" }) {
  const lockDir = path.join(projectDir, "data", "deploy-operation.lock");
  if (operationLockToken) {
    return createBorrowedOperationLockAdapter({ lockDir, token: operationLockToken });
  }
  return createOperationLockAdapter({ lockDir });
}

function formatLogValue(value) {
  if (!value || typeof value !== "object") return value;
  if (value instanceof Error) return value.stack || value.message;
  return JSON.stringify(value);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = args.apply === "1" ? "apply" : args["dry-run"] === "1" ? "dry-run" : args.mode;
  const result = await runBackupRetention({
    projectDir: args["project-dir"],
    mode,
    operationLockToken: args["operation-lock-token"],
    useConfiguredMode: args["configured-mode"] === "1"
  });
  writeJson(result);
  if (result.ok !== true) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
