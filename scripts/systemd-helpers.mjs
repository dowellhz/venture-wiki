import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export function readCliArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const value = String(argv[index] || "");
    if (!value.startsWith("--")) continue;
    const next = argv[index + 1];
    if (!next || String(next).startsWith("--")) args[value.slice(2)] = "1";
    else {
      args[value.slice(2)] = next;
      index += 1;
    }
  }
  return args;
}

export function isEnabled(value) {
  return value === "1" || value === true;
}

export function normalizeUnitName(value, suffix = ".service") {
  const text = String(value || "").trim();
  const name = text.endsWith(suffix) ? text : `${text}${suffix}`;
  if (!/^[A-Za-z0-9_.@:-]+\.(service|timer)$/.test(name)) {
    throw new Error(`invalid systemd unit name: ${name}`);
  }
  return name;
}

export function escapeSystemdValue(value) {
  return String(value || "").replace(/%/g, "%%");
}

export function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed with status ${result.status}`);
}

export function commandSucceeds(command, args) {
  const result = spawnSync(command, args, { stdio: "ignore" });
  return !result.error && result.status === 0;
}

export function buildSystemdTimerUnit({ description, onCalendar, randomizedDelaySec, serviceName }) {
  return [
    "[Unit]",
    `Description=${description}`,
    "",
    "[Timer]",
    `OnCalendar=${onCalendar}`,
    "Persistent=true",
    `RandomizedDelaySec=${randomizedDelaySec}`,
    `Unit=${serviceName}`,
    "",
    "[Install]",
    "WantedBy=timers.target",
    ""
  ].join("\n");
}

export async function installSystemdUnitFiles(files = [], options = {}) {
  const run = options.runCommand || runCommand;
  const write = options.writeFile || writeFile;
  const remove = options.rm || rm;
  const tempDir = await (options.mkdtemp || mkdtemp)(path.join(os.tmpdir(), "wiki-units-"));
  let index = 0;
  try {
    for (const file of files) {
      const tempPath = path.join(tempDir, String(index++));
      await write(tempPath, file.content, { flag: "wx" });
      run("sudo", ["cp", tempPath, file.targetPath]);
    }
    run("sudo", ["systemctl", "daemon-reload"]);
    await options.afterReload?.(run);
  } finally {
    await remove(tempDir, { recursive: true, force: true });
  }
}
