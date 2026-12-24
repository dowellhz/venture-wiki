#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import {
  buildSystemdTimerUnit,
  escapeSystemdValue,
  installSystemdUnitFiles,
  normalizeUnitName,
  readCliArgs
} from "./systemd-helpers.mjs";

const { writeJson, writeStderr, writeStdout } = cliOutput;
const DEFAULT_SERVICE_NAME = "enterprise-wiki-legacy-governance-observe.service";
const DEFAULT_TIMER_NAME = "enterprise-wiki-legacy-governance-observe.timer";

export function parseArgs(argv = [], env = process.env) {
  const args = readCliArgs(argv);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return {
    install: args.install === "1" || args.install === true,
    json: args.json === "1" || args.json === true,
    projectDir: String(args["project-dir"] || env.REMOTE_DIR || env.WIKI_PROJECT_DIR || repoRoot).trim(),
    serviceName: normalizeUnitName(args.service || env.LEGACY_GOVERNANCE_OBSERVE_SERVICE || DEFAULT_SERVICE_NAME, ".service"),
    timerName: normalizeUnitName(args.timer || env.LEGACY_GOVERNANCE_OBSERVE_TIMER || DEFAULT_TIMER_NAME, ".timer"),
    user: String(args.user || env.LEGACY_GOVERNANCE_OBSERVE_USER || env.USER || "").trim(),
    onCalendar: String(args.calendar || env.LEGACY_GOVERNANCE_OBSERVE_CALENDAR || "*-*-* 03:20:00").trim(),
    randomizedDelaySec: String(args["random-delay"] || env.LEGACY_GOVERNANCE_OBSERVE_RANDOM_DELAY || "10m").trim()
  };
}

export function buildLegacyGovernanceObserveSystemdUnits(options = {}) {
  const projectDir = String(options.projectDir || "").trim();
  if (!projectDir) throw new Error("projectDir is required");
  const serviceName = normalizeUnitName(options.serviceName || DEFAULT_SERVICE_NAME, ".service");
  const timerName = normalizeUnitName(options.timerName || DEFAULT_TIMER_NAME, ".timer");
  const user = String(options.user || "").trim();
  const service = [
    "[Unit]",
    "Description=Enterprise Wiki legacy data governance observation",
    "Wants=network-online.target postgresql.service",
    "After=network-online.target postgresql.service",
    "",
    "[Service]",
    "Type=oneshot",
    ...(user ? [`User=${escapeSystemdValue(user)}`] : []),
    `WorkingDirectory=${escapeSystemdValue(projectDir)}`,
    "Environment=NODE_ENV=production",
    "ExecStart=/usr/bin/env npm run legacy:governance:observe",
    "Nice=5",
    ""
  ].join("\n");
  const timer = buildSystemdTimerUnit({
    description: "Run Enterprise Wiki legacy data governance observation daily",
    onCalendar: options.onCalendar || "*-*-* 03:20:00",
    randomizedDelaySec: options.randomizedDelaySec || "10m",
    serviceName
  });
  return { serviceName, timerName, service, timer };
}

export async function installLegacyGovernanceObserveSystemd(options = {}) {
  const units = buildLegacyGovernanceObserveSystemdUnits(options);
  await installSystemdUnitFiles([
    { targetPath: `/etc/systemd/system/${units.serviceName}`, content: units.service },
    { targetPath: `/etc/systemd/system/${units.timerName}`, content: units.timer }
  ], {
    afterReload: (run) => run("sudo", ["systemctl", "enable", "--now", units.timerName])
  });
  return { ok: true, serviceName: units.serviceName, timerName: units.timerName };
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  if (!options.install) {
    const units = buildLegacyGovernanceObserveSystemdUnits(options);
    if (options.json) writeJson(units);
    else {
      writeStdout(`# ${units.serviceName}\n${units.service}`);
      writeStdout(`# ${units.timerName}\n${units.timer}`);
    }
    return;
  }
  const result = await installLegacyGovernanceObserveSystemd(options);
  writeJson(result);
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
