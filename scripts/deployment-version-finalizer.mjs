"use strict";

import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { Result } = require("../shared/result.js");
const {
  describeProductionRuntimeContracts,
  describeProductionRuntimeUnit
} = require("../core/production-runtime-units.js");

export function createDeploymentVersionFinalizer({
  fileSystem = fs,
  fetchImpl = fetch,
  now = () => new Date().toISOString(),
  processId = process.pid
} = {}) {
  async function finalize({ rootDir, commit, ref, baseUrl } = {}) {
    const normalized = normalizeInput({ rootDir, commit, ref, baseUrl });
    if (!normalized.ok) return normalized;
    const deploymentFile = path.join(normalized.rootDir, ".deployment-version.json");
    const temporaryFile = `${deploymentFile}.tmp.${processId}`;
    const rollbackFile = `${deploymentFile}.rollback.${processId}`;
    let hadPrevious = false;
    try {
      hadPrevious = await fileExists(fileSystem, deploymentFile);
      if (hadPrevious) await fileSystem.copyFile(deploymentFile, rollbackFile);
      const metadata = {
        commit: normalized.commit,
        ref: normalized.ref,
        deployedAt: now(),
        runtimeUnits: describeProductionRuntimeContracts()
      };
      await fileSystem.writeFile(
        temporaryFile,
        `${JSON.stringify(metadata, null, 2)}\n`,
        { mode: 0o644 }
      );
      await fileSystem.rename(temporaryFile, deploymentFile);
      await verifyHealthDeployment({
        baseUrl: normalized.baseUrl,
        commit: normalized.commit,
        ref: normalized.ref,
        fetchImpl
      });
      await safeUnlink(fileSystem, rollbackFile);
      return Result.ok(metadata);
    } catch (error) {
      await safeUnlink(fileSystem, temporaryFile);
      if (hadPrevious) await fileSystem.rename(rollbackFile, deploymentFile).catch(() => {});
      else await safeUnlink(fileSystem, deploymentFile);
      return Result.fail(error);
    }
  }
  return { finalize };
}

function normalizeInput({ rootDir, commit, ref, baseUrl }) {
  const values = {
    rootDir: String(rootDir || "").trim(),
    commit: String(commit || "").trim(),
    ref: String(ref || "").trim(),
    baseUrl: String(baseUrl || "").trim().replace(/\/+$/, "")
  };
  if (!values.rootDir) return Result.fail("deployment version finalizer requires rootDir");
  if (!/^[0-9a-f]{40}$/i.test(values.commit)) {
    return Result.fail("deployment version finalizer requires a full Git commit");
  }
  if (values.ref !== "main") return Result.fail("deployment version finalizer requires ref=main");
  if (!values.baseUrl) return Result.fail("deployment version finalizer requires baseUrl");
  return Result.ok(values);
}

async function verifyHealthDeployment({ baseUrl, commit, ref, fetchImpl }) {
  const response = await fetchImpl(`${baseUrl}/api/health`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(5000)
  });
  const payload = await response.json().catch(() => null);
  const wikiApi = describeProductionRuntimeUnit("wiki-api");
  if (
    !response.ok
    || payload?.ok !== true
    || payload?.kind !== "liveness"
    || payload?.deployment?.commit !== commit
    || payload?.deployment?.ref !== ref
    || payload?.runtimeUnit?.name !== wikiApi.name
    || payload?.runtimeUnit?.contractVersion !== wikiApi.contractVersion
    || payload?.runtimeUnit?.capabilityVersion !== wikiApi.capabilityVersion
  ) {
    throw new Error("health endpoint did not expose the finalized deployment and runtime contract versions");
  }
}

async function fileExists(fileSystem, file) {
  try {
    await fileSystem.access(file);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

async function safeUnlink(fileSystem, file) {
  try {
    await fileSystem.unlink(file);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

function parseArgs(argv = []) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = String(argv[index] || "");
    if (!key.startsWith("--")) continue;
    const value = argv[index + 1];
    if (!value || String(value).startsWith("--")) continue;
    values[key.slice(2)] = value;
    index += 1;
  }
  return values;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await createDeploymentVersionFinalizer().finalize({
    rootDir: args["root-dir"],
    commit: args.commit,
    ref: args.ref,
    baseUrl: args["base-url"]
  });
  if (!result.ok) {
    process.stderr.write(`deployment version finalization failed: ${result.error}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`deployment version verified: ${result.ref} ${result.commit}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
