#!/usr/bin/env node

import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import {
  commandSucceeds,
  escapeSystemdValue,
  isEnabled,
  normalizeUnitName,
  readCliArgs,
  runCommand
} from "./systemd-helpers.mjs";

const { writeJson, writeStderr, writeStdout } = cliOutput;
const DEFAULT_SERVICE_NAME = "open-deep-research.service";
const MANAGED_OVERRIDE_NAME = "90-enterprise-wiki-managed.conf";

export function parseArgs(argv = [], env = process.env) {
  const args = readCliArgs(argv);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return {
    install: isEnabled(args.install),
    start: isEnabled(args.start),
    restartIfActive: isEnabled(args["restart-if-active"]),
    json: isEnabled(args.json),
    projectDir: String(args["project-dir"] || env.REMOTE_DIR || env.WIKI_PROJECT_DIR || repoRoot).trim(),
    serviceName: normalizeUnitName(args.service || env.OPEN_DEEP_RESEARCH_SERVICE || DEFAULT_SERVICE_NAME),
    user: String(args.user || env.OPEN_DEEP_RESEARCH_USER || env.USER || "").trim()
  };
}

export function buildOpenDeepResearchSystemdUnit(options = {}) {
  const projectDir = String(options.projectDir || "").trim();
  if (!projectDir) throw new Error("projectDir is required");
  const serviceName = normalizeUnitName(options.serviceName || DEFAULT_SERVICE_NAME);
  const user = String(options.user || "").trim();
  const startScript = path.join(projectDir, "scripts", "start-open-deep-research.sh");
  const service = [
    "[Unit]",
    "Description=Enterprise Wiki Open Deep Research",
    "Wants=network-online.target",
    "After=network-online.target",
    "StartLimitIntervalSec=600",
    "StartLimitBurst=2",
    "",
    "[Service]",
    "Type=simple",
    ...(user ? [`User=${escapeSystemdValue(user)}`] : []),
    `WorkingDirectory=${escapeSystemdValue(projectDir)}`,
    "Environment=MALLOC_ARENA_MAX=2",
    "Environment=PYTHONMALLOC=malloc",
    `ExecStart=/usr/bin/env bash ${escapeSystemdValue(startScript)}`,
    "Restart=on-failure",
    "RestartSec=30",
    "TimeoutStopSec=60",
    "KillMode=control-group",
    "MemoryAccounting=true",
    "MemoryHigh=2800M",
    "MemoryMax=3000M",
    "MemorySwapMax=512M",
    "OOMPolicy=stop",
    "TasksMax=256",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    ""
  ].join("\n");
  const managedOverride = [
    "[Service]",
    "MemoryAccounting=true",
    "MemoryHigh=2800M",
    "MemoryMax=3000M",
    "MemorySwapMax=512M",
    "OOMPolicy=stop",
    "TasksMax=256",
    ""
  ].join("\n");
  return { serviceName, service, managedOverride };
}

export async function installOpenDeepResearchSystemd(options = {}) {
  const unit = buildOpenDeepResearchSystemdUnit(options);
  const overrideDirectory = `/etc/systemd/system/${unit.serviceName}.d`;
  const wasActive = commandSucceeds("systemctl", ["is-active", "--quiet", unit.serviceName]);
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wiki-odr-"));
  const servicePath = path.join(tempDir, "unit.service");
  const overridePath = path.join(tempDir, "override.conf");
  try {
    await writeFile(servicePath, unit.service, { flag: "wx" });
    await writeFile(overridePath, unit.managedOverride, { flag: "wx" });
    runCommand("sudo", ["cp", servicePath, `/etc/systemd/system/${unit.serviceName}`]);
    runCommand("sudo", ["mkdir", "-p", overrideDirectory]);
    runCommand("sudo", ["cp", overridePath, path.join(overrideDirectory, MANAGED_OVERRIDE_NAME)]);
    runCommand("sudo", ["systemctl", "daemon-reload"]);
    if (options.start) {
      runCommand("sudo", ["systemctl", "enable", unit.serviceName]);
      runCommand("sudo", ["systemctl", options.restartIfActive && wasActive ? "restart" : "start", unit.serviceName]);
    } else if (options.restartIfActive && wasActive) {
      runCommand("sudo", ["systemctl", "restart", unit.serviceName]);
    }
    return {
      ok: true,
      serviceName: unit.serviceName,
      activeBeforeInstall: wasActive,
      started: Boolean(options.start),
      restarted: Boolean(options.restartIfActive && wasActive)
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  if (!options.install) {
    const unit = buildOpenDeepResearchSystemdUnit(options);
    if (options.json) writeJson(unit);
    else writeStdout(`# ${unit.serviceName}\n${unit.service}`);
    return;
  }
  writeJson(await installOpenDeepResearchSystemd(options));
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
