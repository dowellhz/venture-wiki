#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import {
  defaultLightpandaInstallRoot,
  resolveLightpandaBinaryPath
} from "./install-lightpanda-runtime.mjs";
import {
  escapeSystemdValue,
  installSystemdUnitFiles,
  normalizeUnitName,
  readCliArgs
} from "./systemd-helpers.mjs";

const { writeJson, writeStderr, writeStdout } = cliOutput;
const DEFAULT_SERVICE_NAME = "enterprise-wiki-lightpanda.service";

export function parseArgs(argv = [], env = process.env) {
  const args = readCliArgs(argv);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const installRoot = String(args["install-root"] || env.LIGHTPANDA_INSTALL_ROOT || defaultLightpandaInstallRoot()).trim();
  return {
    install: args.install === "1" || args.install === true,
    json: args.json === "1" || args.json === true,
    projectDir: String(args["project-dir"] || env.REMOTE_DIR || env.WIKI_PROJECT_DIR || repoRoot).trim(),
    serviceName: normalizeUnitName(args.service || env.LIGHTPANDA_SERVICE || DEFAULT_SERVICE_NAME),
    user: String(args.user || env.LIGHTPANDA_USER || env.USER || "").trim(),
    binaryPath: String(args.binary || env.LIGHTPANDA_BINARY_PATH || resolveLightpandaBinaryPath({ installRoot })).trim(),
    host: String(args.host || env.LIGHTPANDA_HOST || "127.0.0.1").trim(),
    port: positiveInt(args.port || env.LIGHTPANDA_PORT, 9222)
  };
}

export function buildLightpandaSystemdUnit(options = {}) {
  const projectDir = String(options.projectDir || "").trim();
  const binaryPath = String(options.binaryPath || "").trim();
  if (!projectDir) throw new Error("projectDir is required");
  if (!path.isAbsolute(binaryPath)) throw new Error("an absolute Lightpanda binary path is required");
  const serviceName = normalizeUnitName(options.serviceName || DEFAULT_SERVICE_NAME);
  const user = String(options.user || "").trim();
  const host = String(options.host || "127.0.0.1").trim();
  if (!["127.0.0.1", "::1"].includes(host)) throw new Error("Lightpanda must listen on a loopback address");
  const port = positiveInt(options.port, 9222);
  const service = [
    "[Unit]",
    "Description=Enterprise Wiki Lightpanda CDP browser",
    "Wants=network-online.target",
    "After=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    ...(user ? [`User=${escapeSystemdValue(user)}`] : []),
    `WorkingDirectory=${escapeSystemdValue(projectDir)}`,
    "Environment=LIGHTPANDA_DISABLE_CORE_DUMP=1",
    `ExecStart=${escapeSystemdValue(binaryPath)} serve --host ${host} --port ${port} --cdp-max-connections 4 --http-max-concurrent 20 --v8-max-heap-mb 128 --watchdog-ms 15000 --log-level warn`,
    "Restart=on-failure",
    "RestartSec=3",
    "TimeoutStopSec=15",
    "NoNewPrivileges=true",
    "PrivateTmp=true",
    "ProtectSystem=strict",
    "ProtectHome=read-only",
    "MemoryHigh=192M",
    "MemoryMax=256M",
    "TasksMax=64",
    "LimitNOFILE=4096",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    ""
  ].join("\n");
  return { serviceName, service };
}

export async function installLightpandaSystemd(options = {}) {
  const unit = buildLightpandaSystemdUnit(options);
  await installSystemdUnitFiles([
    { targetPath: `/etc/systemd/system/${unit.serviceName}`, content: unit.service }
  ], {
    afterReload: (run) => {
      run("sudo", ["systemctl", "enable", "--now", unit.serviceName]);
      run("sudo", ["systemctl", "restart", unit.serviceName]);
    }
  });
  return { ok: true, serviceName: unit.serviceName };
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback;
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  if (!options.install) {
    const unit = buildLightpandaSystemdUnit(options);
    if (options.json) writeJson(unit);
    else writeStdout(`# ${unit.serviceName}\n${unit.service}`);
    return;
  }
  writeJson(await installLightpandaSystemd(options));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
