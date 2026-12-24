"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("Lightpanda systemd unit is loopback-only and resource bounded", async () => {
  const { buildLightpandaSystemdUnit } = await import("../scripts/lightpanda-systemd.mjs");
  const unit = buildLightpandaSystemdUnit({
    projectDir: "/srv/wiki/current",
    binaryPath: "/srv/lightpanda/1.0.0/lightpanda-x86_64-linux",
    user: "wiki"
  });
  assert.equal(unit.serviceName, "enterprise-wiki-lightpanda.service");
  assert.match(unit.service, /User=wiki/);
  assert.match(unit.service, /serve --host 127\.0\.0\.1 --port 9222/);
  assert.match(unit.service, /--cdp-max-connections 4/);
  assert.match(unit.service, /--v8-max-heap-mb 128/);
  assert.match(unit.service, /NoNewPrivileges=true/);
  assert.match(unit.service, /ProtectHome=read-only/);
  assert.match(unit.service, /MemoryHigh=192M/);
  assert.match(unit.service, /MemoryMax=256M/);
  assert.throws(() => buildLightpandaSystemdUnit({
    projectDir: "/srv/wiki/current",
    binaryPath: "/srv/lightpanda/lightpanda",
    host: "0.0.0.0"
  }), /loopback/);
});
