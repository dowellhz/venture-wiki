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
  assert.equal(fixture.runs[0].status, "completed");
  assert.equal(fixture.config.fixture, true);
});

test("smoke radar seeding uses the incremental transaction and propagates persistence failure", async () => {
  const { seedFinancingRadarFixture } = await import("../scripts/smoke-fixture-bootstrap.mjs");
  let called = false;
  await seedFinancingRadarFixture({ writeFinancingRadarScan: async input => {
    called = true;
    assert.deepEqual(input.expectedCandidates, []);
    assert.equal(input.candidates[0].id, "smoke-radar-candidate");
    assert.equal(input.run.id, "smoke-radar-run");
    assert.equal(input.run.at, input.run.startedAt);
    return { ok: true };
  } });
  assert.equal(called, true);
  await assert.rejects(seedFinancingRadarFixture({ writeFinancingRadarScan: async () => ({ ok: false, error: "persist failed" }) }), /persist failed/);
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
