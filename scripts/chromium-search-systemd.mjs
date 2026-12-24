#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import {
  escapeSystemdValue,
  installSystemdUnitFiles,
  normalizeUnitName,
  readCliArgs
} from "./systemd-helpers.mjs";

const { writeJson, writeStderr, writeStdout } = cliOutput;
const DEFAULT_SERVICE_NAME = "enterprise-wiki-chromium-search.service";

export function parseArgs(argv = [], env = process.env) {
  const args = readCliArgs(argv);
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  return {
    install: args.install === "1" || args.install === true,
    json: args.json === "1" || args.json === true,
    projectDir: String(args["project-dir"] || env.REMOTE_DIR || env.WIKI_PROJECT_DIR || repoRoot).trim(),
    serviceName: normalizeUnitName(args.service || env.CHROMIUM_SEARCH_SERVICE || DEFAULT_SERVICE_NAME),
    user: String(args.user || env.CHROMIUM_SEARCH_USER || env.USER || "").trim()
  };
}

export function buildChromiumSearchSystemdUnit(options = {}) {
  const projectDir = String(options.projectDir || "").trim();
  if (!projectDir) throw new Error("projectDir is required");
  const serviceName = normalizeUnitName(options.serviceName || DEFAULT_SERVICE_NAME);
  const user = String(options.user || "").trim();
  const service = [
    "[Unit]",
    "Description=Enterprise Wiki Chromium search adapter",
    "Wants=network-online.target enterprise-wiki-lightpanda.service",
    "After=network-online.target enterprise-wiki-lightpanda.service",
    "",
    "[Service]",
    "Type=simple",
    ...(user ? [`User=${escapeSystemdValue(user)}`] : []),
    `WorkingDirectory=${escapeSystemdValue(projectDir)}`,
    "Environment=NODE_ENV=production",
    "Environment=CHROMIUM_SEARCH_LIGHTPANDA_CDP_URL=http://127.0.0.1:9222",
    "ExecStart=/usr/bin/env npm run chromium-search:start",
    "Restart=on-failure",
    "RestartSec=5",
    "TimeoutStopSec=20",
    "KillSignal=SIGTERM",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    ""
  ].join("\n");
  return { serviceName, service };
}

export async function installChromiumSearchSystemd(options = {}) {
  const unit = buildChromiumSearchSystemdUnit(options);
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

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  if (!options.install) {
    const unit = buildChromiumSearchSystemdUnit(options);
    if (options.json) writeJson(unit);
    else writeStdout(`# ${unit.serviceName}\n${unit.service}`);
    return;
  }
  writeJson(await installChromiumSearchSystemd(options));
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
