"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceLeaseMonitor } = require("../radar-company/manual-evidence-lease-monitor.js");
function fixture(checkWork) {
  let claim = { work: { version: 1 } }, tick, lost, cancelled = false;
  const monitor = createManualEvidenceLeaseMonitor({ checkWork, getClaim: () => claim, onLost: error => { lost = error; },
    schedule: (fn, ms) => { assert.equal(ms, 5000); tick = fn; return 1; }, cancel: () => { cancelled = true; } });
  return { monitor, tick: () => tick(), advance: () => { claim = { work: { version: 2 } }; }, lost: () => lost, cancelled: () => cancelled };
}
test("lease monitor cancels a lost owner and fails closed on query errors", async () => {
  const f = fixture(async () => false); await f.monitor.check();
  assert.equal(f.lost().code, "RADAR_CANDIDATE_LEASE_LOST"); await f.monitor.stop(); assert.equal(f.cancelled(), true);
  const error = fixture(async () => { throw new Error("database offline"); }); await error.tick();
  assert.equal(error.lost().code, "RADAR_CANDIDATE_LEASE_CHECK_FAILED"); await error.monitor.stop();
});
test("a local checkpoint advance does not turn an old version read into spurious cancellation", async () => {
  let finish, calls = 0;
  const f = fixture(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
  const pending = f.monitor.check(); await Promise.resolve();
  f.tick(); assert.equal(calls, 1); f.advance(); finish(false); await pending;
  assert.equal(f.lost(), undefined);
  const current = f.tick(); await Promise.resolve(); finish(false); await current;
  assert.equal(f.lost().code, "RADAR_CANDIDATE_LEASE_LOST"); await f.monitor.stop();
});
test("stopping waits for an in-flight read and ignores its late failure", async () => {
  let finish;
  const f = fixture(() => new Promise(resolve => { finish = resolve; }));
  const pending = f.tick(); await Promise.resolve();
  const stopped = f.monitor.stop(); finish(false); await pending; await stopped;
  await f.tick(); assert.equal(f.lost(), undefined); assert.equal(f.cancelled(), true);
});
