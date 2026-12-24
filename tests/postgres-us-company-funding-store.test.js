"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresUsCompanyFundingStore } = require("../storage/postgres/postgres-us-company-funding-store.js");

test("US company funding store replaces claims, events and projection in one transaction", async () => {
  const calls = [];
  const client = { query: async (sql, params = []) => { calls.push({ sql: String(sql), params }); return { rows: [] }; } };
  const store = createPostgresUsCompanyFundingStore({
    query: client.query,
    withClient: async (callback) => callback(client)
  });
  const result = await store.replaceUsCompanyFundingBundle("us_1", {
    claims: [{ id: "claim_1", fieldKey: "investors", status: "accepted", confidence: 0.9, metadata: { fundingEventKey: "event_1" } }],
    canonicalEvents: [{
      id: "event_1",
      date: "2026-07-07",
      round: "B轮",
      investors: [{ id: "investor_1", name: "Fund A", normalizedName: "fund a" }],
      fieldEvidence: { investors: { projectionEligible: true } }
    }],
    projection: { schemaVersion: 3, sourceRevision: "funding:3:abc", sourceHash: "abc" }
  });

  assert.equal(result.ok, true);
  assert.ok(calls.some((call) => call.sql.includes("BEGIN")));
  assert.ok(calls.some((call) => call.sql.includes("wiki_us_company_funding_claims")));
  assert.ok(calls.some((call) => call.sql.includes("wiki_investor_entities")));
  const registryWrite = calls.find((call) => call.sql.includes("wiki_investor_entities"));
  assert.equal(JSON.parse(registryWrite.params[3]).role, undefined);
  assert.match(registryWrite.sql, /typeConflict/);
  assert.match(registryWrite.sql, /END\) - 'role'/);
  assert.ok(calls.some((call) => call.sql.includes("wiki_us_company_funding_events")));
  assert.ok(calls.some((call) => call.sql.includes("wiki_us_company_projections")));
  assert.ok(calls.some((call) => call.sql.includes("COMMIT")));
});

test("US company funding store only registers projection-eligible investors", async () => {
  const calls = [];
  const client = { query: async (sql, params = []) => { calls.push({ sql: String(sql), params }); return { rows: [] }; } };
  const store = createPostgresUsCompanyFundingStore({
    query: client.query,
    withClient: async (callback) => callback(client)
  });
  await store.replaceUsCompanyFundingBundle("us_1", {
    canonicalEvents: [{
      id: "event_1",
      investors: [{ id: "investor_1", name: "unverified prose", normalizedName: "unverified prose" }],
      fieldEvidence: { investors: { projectionEligible: false } }
    }],
    projection: { schemaVersion: 3, sourceRevision: "funding:3:abc", sourceHash: "abc" }
  });
  assert.equal(calls.some((call) => call.sql.includes("wiki_investor_entities")), false);
});

test("US company funding update appends a stable relationship projection event in the same transaction", async () => {
  const events = [];
  const client = { query: async () => ({ rows: [] }) };
  const store = createPostgresUsCompanyFundingStore({
    query: client.query,
    withClient: async (callback) => callback(client),
    appendOutboxEventWithClient: async (tx, event) => {
      assert.equal(tx, client);
      events.push(event);
    },
    now: () => "2026-10-05T00:00:00.000Z"
  });
  const bundle = {
    canonicalEvents: [{ id: "event_1" }],
    projection: { schemaVersion: 3, sourceRevision: "funding:3:abc", sourceHash: "abc" }
  };

  await store.replaceUsCompanyFundingBundle("us_1", bundle);
  await store.replaceUsCompanyFundingBundle("us_1", bundle);

  assert.equal(events.length, 2);
  assert.equal(events[0].eventType, "us-company.funding-updated.v1");
  assert.equal(events[0].eventId, events[1].eventId);
  assert.equal(events[0].aggregateId, "us_1");
  assert.deepEqual(events[0].payload.canonicalEventIds, ["event_1"]);
});

test("US company funding update rolls back when its durable relationship event cannot persist", async () => {
  const calls = [];
  const client = {
    query: async (sql) => {
      calls.push(String(sql).trim());
      return { rows: [] };
    }
  };
  const store = createPostgresUsCompanyFundingStore({
    query: client.query,
    withClient: async (callback) => callback(client),
    appendOutboxEventWithClient: async () => { throw new Error("outbox unavailable"); }
  });

  await assert.rejects(
    () => store.replaceUsCompanyFundingBundle("us_1", {
      canonicalEvents: [{ id: "event_1" }],
      projection: { schemaVersion: 3, sourceRevision: "funding:3:rollback", sourceHash: "rollback" }
    }),
    /outbox unavailable/
  );
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.equal(calls.includes("COMMIT"), false);
});

test("US company funding store registers accepted equityInvestors", async () => {
  const calls = [];
  const client = { query: async (sql, params = []) => { calls.push({ sql: String(sql), params }); return { rows: [] }; } };
  const store = createPostgresUsCompanyFundingStore({
    query: client.query,
    withClient: async (callback) => callback(client)
  });
  await store.replaceUsCompanyFundingBundle("us_1", {
    canonicalEvents: [{
      id: "event_1",
      equityInvestors: [{
        id: "investor_equity_1",
        name: "Equity Fund",
        normalizedName: "equity fund",
        financingRole: "equity_investor"
      }],
      fieldEvidence: {
        investors: { projectionEligible: false },
        equityInvestors: { projectionEligible: true }
      }
    }],
    projection: { schemaVersion: 3, sourceRevision: "funding:3:abc", sourceHash: "abc" }
  });
  const registryWrite = calls.find((call) => call.sql.includes("wiki_investor_entities"));
  assert.equal(registryWrite.params[0], "investor_equity_1");
});

test("US company funding store reconciles investor registry metadata and eligibility", async () => {
  const calls = [];
  let inspection = 0;
  const query = async (sql) => {
    calls.push(String(sql));
    if (String(sql).includes("WITH eligible_investors")) {
      inspection += 1;
      return { rows: [inspection === 1
        ? { total: 10, role_pollution: 3, ineligible: 2 }
        : { total: 8, role_pollution: 0, ineligible: 0 }] };
    }
    return { rows: [] };
  };
  const client = { query };
  const store = createPostgresUsCompanyFundingStore({ query, withClient: async (callback) => callback(client) });
  const result = await store.reconcileUsCompanyInvestorRegistry({ execute: true });
  assert.deepEqual(result, {
    ok: true,
    executed: true,
    before: { total: 10, rolePollution: 3, ineligible: 2 },
    after: { total: 8, rolePollution: 0, ineligible: 0 }
  });
  assert.ok(calls.some((sql) => sql.includes("data = data - 'role'")));
  assert.ok(calls.some((sql) => sql.includes("DELETE FROM wiki_investor_entities")));
});

test("US company funding store rejects pre-v3 projections", async () => {
  const store = createPostgresUsCompanyFundingStore({
    query: async () => ({ rows: [] }),
    withClient: async () => { throw new Error("transaction should not start"); }
  });
  const result = await store.replaceUsCompanyFundingBundle("us_1", {
    projection: { schemaVersion: 2, sourceRevision: "funding:2:abc", sourceHash: "abc" }
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /v3 required/);
});
