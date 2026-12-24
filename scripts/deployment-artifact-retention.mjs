#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";
import loggerModule from "../shared/logger.js";
import serviceModule from "../ops/deployment-artifact-retention-service.js";
import repositoryModule from "../ops/filesystem-deployment-artifact-repository.js";
import lockModule from "../ops/operation-lock-adapter.js";

const { loadEnvFile, getOperationsRetentionConfig } = runtimeConfig;
const { writeJson, writeStderr } = cliOutput;
const { createLogger } = loggerModule;
const { createDeploymentArtifactRetentionService } = serviceModule;
const { createFilesystemDeploymentArtifactRepository } = repositoryModule;
const { createOperationLockAdapter } = lockModule;

export async function runDeploymentArtifactRetention(options = {}) {
  const projectDir = path.resolve(options.projectDir || path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  await (options.loadEnvFile || loadEnvFile)(path.join(projectDir, ".env"));
  const config = options.config || getOperationsRetentionConfig();
  const policy = config.deploymentArtifacts;
  const mode = options.mode || (options.useConfiguredMode === true ? policy.mode : "dry-run");
  if (!["off", "dry-run", "apply"].includes(mode)) throw new Error(`unsupported deployment artifact retention mode: ${mode}`);
  if (mode === "off") return { ok: true, skipped: true, reason: "deployment_artifact_retention_off" };
  const logger = options.logger || createLogger({ name: "deployment-artifact-retention" });
  const lock = options.lock || (options.lockOwnedByDeploy === true
    ? { tryAcquire: async () => ({ acquired: true, token: "deployment-lock" }), release: async () => true }
    : createOperationLockAdapter({ lockDir: path.join(projectDir, "data", "deploy-operation.lock") }));
  const service = createDeploymentArtifactRetentionService({
    repository: options.repository || createFilesystemDeploymentArtifactRepository({ projectDir }),
    lock,
    logger,
    audit: options.audit || { record: async (type, detail) => logger.info(type, detail) }
  });
  return service.run({
    apply: mode === "apply",
    policy: {
      ...policy,
      currentRelease: options.currentRelease || await readCurrentRelease(projectDir),
      previousRelease: options.previousRelease || "",
      protectedReleases: [options.protectedRelease].filter(Boolean)
    },
    limits: policy
  });
}

function parseArgs(argv = []) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) continue;
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) values[key.slice(2)] = "1";
    else { values[key.slice(2)] = next; index += 1; }
  }
  return values;
}

async function readCurrentRelease(projectDir) {
  try { return await fs.readlink(path.join(projectDir, "current")); } catch { return ""; }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = args.apply === "1" ? "apply" : args["dry-run"] === "1" ? "dry-run" : args.mode;
  const result = await runDeploymentArtifactRetention({
    projectDir: args["project-dir"],
    previousRelease: args["previous-release"],
    protectedRelease: args["protected-release"],
    mode,
    useConfiguredMode: args["configured-mode"] === "1",
    lockOwnedByDeploy: args["lock-owned-by-deploy"] === "1"
  });
  writeJson(result);
  if (result.ok !== true) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => { writeStderr(error?.stack || error); process.exit(1); });
}
