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
const DEFAULT_SERVICE_NAME = "enterprise-wiki-wiki-jobs-cleanup.service";
const DEFAULT_TIMER_NAME = "enterprise-wiki-wiki-jobs-cleanup.timer";

export function parseArgs(argv = [], env = process.env) {
  const args = readCliArgs(argv);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return {
    install: args.install === "1" || args.install === true,
    json: args.json === "1" || args.json === true,
    projectDir: String(args["project-dir"] || env.REMOTE_DIR || env.WIKI_PROJECT_DIR || repoRoot).trim(),
    serviceName: normalizeUnitName(args.service || env.WIKI_JOBS_CLEANUP_SERVICE || DEFAULT_SERVICE_NAME, ".service"),
    timerName: normalizeUnitName(args.timer || env.WIKI_JOBS_CLEANUP_TIMER || DEFAULT_TIMER_NAME, ".timer"),
    user: String(args.user || env.WIKI_JOBS_CLEANUP_USER || env.USER || "").trim(),
    onCalendar: String(args.calendar || env.WIKI_JOBS_CLEANUP_CALENDAR || "*-*-* 03:45:00").trim(),
    randomizedDelaySec: String(args["random-delay"] || env.WIKI_JOBS_CLEANUP_RANDOM_DELAY || "10m").trim()
  };
}

export function buildWikiJobsCleanupSystemdUnits(options = {}) {
  const projectDir = String(options.projectDir || "").trim();
  if (!projectDir) throw new Error("projectDir is required");
  const serviceName = normalizeUnitName(options.serviceName || DEFAULT_SERVICE_NAME, ".service");
  const timerName = normalizeUnitName(options.timerName || DEFAULT_TIMER_NAME, ".timer");
  const user = String(options.user || "").trim();
  const service = [
    "[Unit]",
    "Description=Enterprise Wiki wiki_jobs retention cleanup",
    "Wants=network-online.target postgresql.service",
    "After=network-online.target postgresql.service",
    "",
    "[Service]",
    "Type=oneshot",
    ...(user ? [`User=${escapeSystemdValue(user)}`] : []),
    `WorkingDirectory=${escapeSystemdValue(projectDir)}`,
    "Environment=NODE_ENV=production",
    "ExecStart=/usr/bin/env npm run jobs:cleanup",
    "Nice=10",
    ""
  ].join("\n");
  const timer = buildSystemdTimerUnit({
    description: "Run Enterprise Wiki wiki_jobs cleanup daily",
    onCalendar: options.onCalendar || "*-*-* 03:45:00",
    randomizedDelaySec: options.randomizedDelaySec || "10m",
    serviceName
  });
  return { serviceName, timerName, service, timer };
}

export async function installWikiJobsCleanupSystemd(options = {}) {
  const units = buildWikiJobsCleanupSystemdUnits(options);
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
    const units = buildWikiJobsCleanupSystemdUnits(options);
    if (options.json) writeJson(units);
    else {
      writeStdout(`# ${units.serviceName}\n${units.service}`);
      writeStdout(`# ${units.timerName}\n${units.timer}`);
    }
    return;
  }
  const result = await installWikiJobsCleanupSystemd(options);
  writeJson(result);
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
