"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { readSystemStatus } = require("../operations/system-status-reader.js");

test("system status reader projects injected process and host metrics", () => {
  const result = readSystemStatus({
    processRuntime: {
      pid: 42,
      platform: "test-os",
      arch: "test-arch",
      memoryUsage: () => ({ rss: 10, heapTotal: 8, heapUsed: 4, external: 2, arrayBuffers: 1 }),
      cpuUsage: () => ({ user: 1000000, system: 500000 }),
      uptime: () => 10
    },
    osRuntime: {
      totalmem: () => 100,
      freemem: () => 40,
      cpus: () => [{}, {}],
      loadavg: () => [1, 2, 3]
    },
    now: () => "2026-10-05T00:00:00.000Z"
  });

  assert.equal(result.process.pid, 42);
  assert.equal(result.process.cpu.percentSinceStart, 15);
  assert.deepEqual(result.system.memory, { total: 100, free: 40, used: 60 });
  assert.equal(result.system.cpuCount, 2);
});
