#!/usr/bin/env node

import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import runtimeConfig from "../shared/runtime-config.js";
import journaldConfigModule from "../ops/journald-retention-config.js";
import cliOutput from "../shared/cli-output.js";
import { readCliArgs, runCommand } from "./systemd-helpers.mjs";

const { getOperationsRetentionConfig } = runtimeConfig;
const { buildJournaldRetentionPlan } = journaldConfigModule;
const { writeJson, writeStderr } = cliOutput;

export function parseArgs(argv = [], env = process.env) {
  const args = readCliArgs(argv);
  const config = getOperationsRetentionConfig(env).journal;
  return {
    install: args.install === "1",
    mode: String(args.mode || config.mode).trim(),
    namespace: String(args.namespace || config.namespace).trim(),
    maxUse: String(args["max-use"] || config.maxUse).trim(),
    keepFree: String(args["keep-free"] || config.keepFree).trim(),
    maxRetentionSec: String(args["max-retention"] || config.maxRetentionSec).trim(),
    compress: args.compress === undefined ? config.compress : args.compress !== "0",
    serviceNames: args.services
      ? String(args.services).split(",").map((value) => value.trim()).filter(Boolean)
      : config.serviceNames
  };
}

export async function installJournaldRetention(options = {}, deps = {}) {
  const plan = buildJournaldRetentionPlan(options);
  if (plan.skipped) return { ok: true, skipped: true, mode: plan.mode };
  const run = deps.runCommand || runCommand;
  const write = deps.writeFile || writeFile;
  const remove = deps.rm || rm;
  const tempDir = await (deps.mkdtemp || mkdtemp)(path.join(os.tmpdir(), "wiki-units-"));
  let index = 0;
  try {
    for (const target of [...plan.configFiles, ...plan.serviceDropIns]) {
      const tempPath = path.join(tempDir, String(index++));
      await write(tempPath, target.content, { flag: "wx" });
      run("sudo", ["mkdir", "-p", path.dirname(target.path)]);
      run("sudo", ["cp", tempPath, target.path]);
    }
    run("sudo", ["systemctl", "daemon-reload"]);
    for (const unit of plan.restartUnits) run("sudo", ["systemctl", "try-restart", unit]);
    return {
      ok: true,
      skipped: false,
      mode: plan.mode,
      configPaths: plan.configFiles.map((item) => item.path),
      serviceDropIns: plan.serviceDropIns.map((item) => item.path)
    };
  } finally {
    await remove(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.install) {
    writeJson(buildJournaldRetentionPlan(options));
    return;
  }
  writeJson(await installJournaldRetention(options));
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
