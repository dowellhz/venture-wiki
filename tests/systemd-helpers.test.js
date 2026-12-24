"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("systemd helpers parse CLI values and render timer units", async () => {
  const {
    buildSystemdTimerUnit,
    isEnabled,
    normalizeUnitName,
    readCliArgs
  } = await import("../scripts/systemd-helpers.mjs");
  const args = readCliArgs(["--install", "--service", "wiki-cleanup", "ignored"]);

  assert.equal(isEnabled(args.install), true);
  assert.equal(args.service, "wiki-cleanup");
  assert.equal(normalizeUnitName(args.service), "wiki-cleanup.service");
  assert.throws(() => normalizeUnitName("bad/unit"), /invalid systemd unit name/);
  assert.match(buildSystemdTimerUnit({
    description: "Run cleanup",
    onCalendar: "daily",
    randomizedDelaySec: "5m",
    serviceName: "wiki-cleanup.service"
  }), /Unit=wiki-cleanup\.service/);
});

test("systemd helper installs generated unit files through injected IO", async () => {
  const { installSystemdUnitFiles } = await import("../scripts/systemd-helpers.mjs");
  const commands = [];
  const writes = [];
  const removed = [];

  await installSystemdUnitFiles([
    { targetPath: "/etc/systemd/system/wiki.service", content: "[Service]\n" }
  ], {
    runCommand: (command, args) => commands.push([command, args]),
    mkdtemp: async () => "/private/units",
    writeFile: async (file, content) => writes.push([file, content]),
    rm: async (file) => removed.push(file),
    afterReload: (run) => run("sudo", ["systemctl", "enable", "--now", "wiki.service"])
  });

  assert.equal(writes.length, 1);
  assert.equal(removed.length, 1);
  assert(commands.some(([, args]) => args.includes("/etc/systemd/system/wiki.service")));
  assert(commands.some(([, args]) => args.includes("daemon-reload")));
  assert(commands.some(([, args]) => args.includes("enable")));
});
