"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("journald retention installer performs no mutation in off mode", async () => {
  const { installJournaldRetention } = await import("../scripts/journald-retention-systemd.mjs");
  const commands = [];
  const result = await installJournaldRetention({ mode: "off" }, {
    runCommand: (...args) => commands.push(args)
  });

  assert.equal(result.skipped, true);
  assert.deepEqual(commands, []);
});

test("journald retention installer copies generated config and reloads systemd", async () => {
  const { installJournaldRetention } = await import("../scripts/journald-retention-systemd.mjs");
  const commands = [];
  const writes = [];
  const removed = [];
  const result = await installJournaldRetention({ mode: "global" }, {
    runCommand: (command, args) => commands.push([command, args]),
    mkdtemp: async () => "/private/units",
    writeFile: async (file, content) => writes.push([file, content]),
    rm: async (file) => removed.push(file)
  });

  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  assert.match(writes[0][1], /SystemMaxUse=1G/);
  assert(commands.some(([, args]) => args.includes("/etc/systemd/journald.conf.d/enterprise-wiki-retention.conf")));
  assert(commands.some(([, args]) => args.includes("daemon-reload")));
  assert.equal(removed.length, 1);
});
