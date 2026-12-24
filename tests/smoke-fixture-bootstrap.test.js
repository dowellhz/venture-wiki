"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("smoke fixture bootstrap requires explicit fixture mode", async () => {
  const { bootstrapSmokeFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  await assert.rejects(() => bootstrapSmokeFixture({
    databaseUrl: "postgresql://wiki@127.0.0.1/wiki_smoke",
    fixtureMode: false,
    password: "fixture-smoke-password"
  }), /WIKI_SMOKE_FIXTURE_MODE/);
});

test("smoke fixture bootstrap rejects non-local databases", async () => {
  const { bootstrapSmokeFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  await assert.rejects(() => bootstrapSmokeFixture({
    databaseUrl: "postgresql://wiki@production.example.com/wiki",
    fixtureMode: true,
    password: "fixture-smoke-password"
  }), /only accepts a local or CI Postgres URL/);
});

test("smoke fixture bootstrap requires the admin username", async () => {
  const { bootstrapSmokeFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  await assert.rejects(() => bootstrapSmokeFixture({
    databaseUrl: "postgresql://wiki@127.0.0.1/wiki_smoke",
    fixtureMode: true,
    username: "smoke-user",
    password: "fixture-smoke-password"
  }), /requires the admin username/);
});

test("smoke fixture includes a non-empty financing radar journey", async () => {
  const { createFinancingRadarFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  const fixture = createFinancingRadarFixture("2026-07-12T00:00:00.000Z");

  assert.equal(fixture.candidates.length, 1);
  assert.equal(fixture.candidates[0].status, "archived");
  assert.equal(fixture.runs[0].status, "succeeded");
  assert.equal(fixture.config.fixture, true);
});

function radarStore(overrides = {}) {
  let queued;
  return {
    enqueueRadarScanJob: async job => {
      queued = job;
      return { ok: true, job };
    },
    claimRadarScanJob: async ({ leaseId }) => ({
      ok: true, claimed: true,
      job: { ...queued, status: "running", leaseId, checkpoint: { scanExecution: { attempts: 2 } } }
    }),
    writeFinancingRadarScan: async () => assert.fail("unexpected scan write"),
    finalizeJob: async job => job,
    ...overrides
  };
}

test("smoke seeding uses the claimed lease and checkpoint for one committed radar scan", async () => {
  const { seedFinancingRadarFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  let write;
  let finalized;
  const result = await seedFinancingRadarFixture(radarStore({
    writeFinancingRadarScan: async input => {
      write = input;
      return { ok: true, inserted: 1 };
    },
    finalizeJob: async job => { finalized = job; return job; }
  }));
  assert.equal(result.inserted, 1);
  assert.equal(finalized.status, "completed");
  assert.equal(finalized.type, "financing-radar-scan");
  assert.ok(finalized.leaseId);
  assert.deepEqual(write.executionLease, { jobId: finalized.id, leaseId: finalized.leaseId });
  assert.equal(write.run.id, "financing_radar_run:" + finalized.id);
  assert.equal(write.run.executionAttempt, 2);
  assert.equal(write.run.at, write.run.startedAt);
  assert.deepEqual(write.expectedCandidates, []);
  assert.equal(write.candidates[0].id, "smoke-radar-candidate");
});

test("smoke seeding refuses existing scans and unclaimed jobs", async () => {
  const { seedFinancingRadarFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  await assert.rejects(seedFinancingRadarFixture(radarStore({
    enqueueRadarScanJob: async () => ({ ok: true, duplicate: true, job: { id: "active" } }),
    claimRadarScanJob: async () => assert.fail("cannot claim an existing scan")
  })), /existing radar scan/);
  await assert.rejects(seedFinancingRadarFixture(radarStore({
    claimRadarScanJob: async () => ({ ok: true, claimed: false })
  })), /did not complete/);
});

test("smoke seeding marks rejected writes and missing inserts as failed", async () => {
  const { seedFinancingRadarFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  for (const [response, expected] of [
    [{ ok: false, error: "persist failed" }, /persist failed/],
    [{ ok: true, inserted: 0 }, /insertion not confirmed/]
  ]) {
    let status;
    await assert.rejects(seedFinancingRadarFixture(radarStore({
      writeFinancingRadarScan: async () => response,
      finalizeJob: async job => { status = job.status; return job; }
    })), expected);
    assert.equal(status, "failed");
  }
});

test("smoke bootstrap validates the exact host, database and absence of connection overrides", async () => {
  const { bootstrapSmokeFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  for (const databaseUrl of ["", "postgresql://localhost/enterprise_wiki",
    "postgresql://localhost.example.org/wiki_smoke", "postgresql://localhost@db.example.org/wiki_smoke",
    "postgresql://localhost/wiki_smoke?host=example.org", "https://localhost/wiki_smoke"]) {
    await assert.rejects(bootstrapSmokeFixture({ databaseUrl, fixtureMode: true }, {
      createStore: () => assert.fail("invalid URL reached store")
    }), /only accepts a local or CI/);
  }
});

test("existing users and sessions are preserved before any fixture write", async () => {
  const { bootstrapSmokeFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  const databaseUrl = "postgresql://localhost/wiki_smoke";
  for (const state of [{ users: [{ username: "owner" }] }, { authSessions: [{ tokenHash: "old" }] }]) {
    let closed = false;
    await assert.rejects(bootstrapSmokeFixture({
      databaseUrl, fixtureMode: true, password: require("node:crypto").randomBytes(24).toString("hex")
    }, {
      createStore: options => {
        assert.equal(options.databaseUrl, databaseUrl);
        return {
          ensureSchema: async () => true,
          readAuthState: async () => state,
          writeAuthState: async () => assert.fail("overwrote auth"),
          writeFinancingRadarScan: async () => assert.fail("wrote radar"),
          close: async () => { closed = true; }
        };
      }
    }), { code: "auth_already_initialized" });
    assert.equal(closed, true);
  }
});
