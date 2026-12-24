"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildDiscoverySearchQueries } = require("../us-company/discovery-query-builder.js");
const {
  isQueryCoolingDown,
  planDiscoveryQueries
} = require("../us-company/discovery-query-planner.js");

test("US discovery planner covers every query family before filling by priority", () => {
  const queries = buildDiscoverySearchQueries({ lookbackDays: 14 });
  const planned = planDiscoveryQueries(queries, [], { limit: 8 });

  assert.equal(planned.length, 8);
  assert.deepEqual(
    Array.from(new Set(planned.map((item) => item.family))).sort(),
    ["generic", "round", "sector", "source"]
  );
});

test("US discovery planner rotates stale queries ahead of recently run queries", () => {
  const queries = buildDiscoverySearchQueries({ lookbackDays: 14 });
  const nowMs = Date.parse("2026-07-19T12:00:00.000Z");
  const ledger = queries.map((query, index) => ({
    queryKey: query.key,
    lastRunAt: index < 20 ? "2026-07-19T11:00:00.000Z" : "2026-07-17T00:00:00.000Z",
    runCount: 2,
    newEventCount: 0
  }));
  const planned = planDiscoveryQueries(queries, ledger, { limit: 12, nowMs });

  assert.ok(planned.some((item) => queries.indexOf(item) >= 20));
  assert.ok(planned.filter((item) => queries.indexOf(item) >= 20).length >= 8);
});

test("US discovery planner prefers queries that produce accepted financing events", () => {
  const queries = [
    { key: "noisy", family: "source", query: "noisy feed" },
    { key: "useful", family: "source", query: "useful feed" }
  ];
  const ledger = [
    {
      queryKey: "noisy",
      lastRunAt: "2026-07-19T11:00:00.000Z",
      runCount: 10,
      resultCount: 100,
      newEventCount: 80,
      acceptedEventCount: 1,
      rejectedEventCount: 79
    },
    {
      queryKey: "useful",
      lastRunAt: "2026-07-19T11:00:00.000Z",
      runCount: 10,
      resultCount: 30,
      newEventCount: 20,
      acceptedEventCount: 12,
      rejectedEventCount: 8
    }
  ];

  const planned = planDiscoveryQueries(queries, ledger, {
    limit: 1,
    nowMs: Date.parse("2026-07-19T12:00:00.000Z"),
    families: []
  });

  assert.equal(planned[0].key, "useful");
});

test("US discovery planner cools down repeatedly empty queries instead of spending the current query budget", () => {
  const nowMs = Date.parse("2026-08-12T00:00:00.000Z");
  const queries = [
    { key: "empty", family: "source", query: "site:empty.example startup funding" },
    { key: "useful", family: "source", query: "site:useful.example startup funding" }
  ];
  const ledger = [{
    queryKey: "empty",
    lastRunAt: "2026-08-11T18:00:00.000Z",
    runCount: 53,
    resultCount: 0,
    newEventCount: 0,
    acceptedEventCount: 0,
    rejectedEventCount: 0
  }, {
    queryKey: "useful",
    lastRunAt: "2026-08-11T23:00:00.000Z",
    runCount: 20,
    resultCount: 30,
    newEventCount: 12,
    acceptedEventCount: 8,
    rejectedEventCount: 4
  }];

  const planned = planDiscoveryQueries(queries, ledger, { limit: 2, nowMs });

  assert.deepEqual(planned.map((item) => item.key), ["useful"]);
  assert.equal(isQueryCoolingDown(ledger[0], nowMs), true);
  assert.equal(isQueryCoolingDown(ledger[0], Date.parse("2026-08-19T18:00:00.000Z")), false);
});

test("US discovery planner does not force a cooled query solely to cover its family", () => {
  const nowMs = Date.parse("2026-08-12T00:00:00.000Z");
  const queries = [
    { key: "noisy_source", family: "source", query: "noisy" },
    { key: "useful_generic", family: "generic", query: "useful" }
  ];
  const planned = planDiscoveryQueries(queries, [{
    queryKey: "noisy_source",
    lastRunAt: "2026-08-11T00:00:00.000Z",
    runCount: 40,
    resultCount: 40,
    newEventCount: 3,
    acceptedEventCount: 0,
    rejectedEventCount: 3
  }], { limit: 2, nowMs });

  assert.deepEqual(planned.map((item) => item.key), ["useful_generic"]);
});

test("US discovery planner cools a query after consecutive empty runs even when it has historical results", () => {
  const nowMs = Date.parse("2026-08-12T00:00:00.000Z");
  const record = {
    lastRunAt: "2026-08-11T18:00:00.000Z",
    runCount: 80,
    resultCount: 120,
    newEventCount: 12,
    acceptedEventCount: 4,
    rejectedEventCount: 8,
    consecutiveZeroResultRuns: 3
  };

  assert.equal(isQueryCoolingDown(record, nowMs), true);
});
