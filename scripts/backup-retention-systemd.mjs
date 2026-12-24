#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";
import {
  buildSystemdTimerUnit,
  escapeSystemdValue,
  installSystemdUnitFiles,
  normalizeUnitName,
  readCliArgs
} from "./systemd-helpers.mjs";

const { getOperationsRetentionConfig } = runtimeConfig;
const { writeJson, writeStderr, writeStdout } = cliOutput;
const DEFAULT_SERVICE_NAME = "enterprise-wiki-backup-retention.service";
const DEFAULT_TIMER_NAME = "enterprise-wiki-backup-retention.timer";

export function parseArgs(argv = [], env = process.env) {
  const args = readCliArgs(argv);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const config = getOperationsRetentionConfig(env);
  return {
    install: args.install === "1",
    json: args.json === "1",
    projectDir: String(args["project-dir"] || env.REMOTE_DIR || env.WIKI_PROJECT_DIR || repoRoot).trim(),
    serviceName: normalizeUnitName(args.service || env.BACKUP_RETENTION_SERVICE || DEFAULT_SERVICE_NAME, ".service"),
    timerName: normalizeUnitName(args.timer || env.BACKUP_RETENTION_TIMER || DEFAULT_TIMER_NAME, ".timer"),
    user: String(args.user || env.BACKUP_RETENTION_USER || env.USER || "").trim(),
    onCalendar: String(args.calendar || config.backup.calendar).trim(),
    randomizedDelaySec: String(args["random-delay"] || config.backup.randomizedDelaySec).trim()
  };
}

export function buildBackupRetentionSystemdUnits(options = {}) {
  const projectDir = String(options.projectDir || "").trim();
  if (!projectDir) throw new Error("projectDir is required");
  const serviceName = normalizeUnitName(options.serviceName || DEFAULT_SERVICE_NAME, ".service");
  const timerName = normalizeUnitName(options.timerName || DEFAULT_TIMER_NAME, ".timer");
  const service = [
    "[Unit]",
    "Description=Enterprise Wiki deployment backup retention",
    "After=local-fs.target",
    "",
    "[Service]",
    "Type=oneshot",
    ...(options.user ? [`User=${escapeSystemdValue(options.user)}`] : []),
    `WorkingDirectory=${escapeSystemdValue(projectDir)}`,
    "Environment=NODE_ENV=production",
    "ExecStart=/usr/bin/env npm run backups:retention:configured",
    "Nice=10",
    ""
  ].join("\n");
  const timer = buildSystemdTimerUnit({
    description: "Run Enterprise Wiki backup retention daily",
    onCalendar: options.onCalendar || "*-*-* 04:30:00",
    randomizedDelaySec: options.randomizedDelaySec || "10m",
    serviceName
  });
  return { serviceName, timerName, service, timer };
}

export async function installBackupRetentionSystemd(options = {}) {
  const units = buildBackupRetentionSystemdUnits(options);
  await installSystemdUnitFiles([
    { targetPath: `/etc/systemd/system/${units.serviceName}`, content: units.service },
    { targetPath: `/etc/systemd/system/${units.timerName}`, content: units.timer }
  ], {
    afterReload: (run) => run("sudo", ["systemctl", "enable", "--now", units.timerName])
  });
  return { ok: true, serviceName: units.serviceName, timerName: units.timerName };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.install) {
    const units = buildBackupRetentionSystemdUnits(options);
    if (options.json) writeJson(units);
    else {
      writeStdout(`# ${units.serviceName}\n${units.service}`);
      writeStdout(`# ${units.timerName}\n${units.timer}`);
    }
    return;
  }
  writeJson(await installBackupRetentionSystemd(options));
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
