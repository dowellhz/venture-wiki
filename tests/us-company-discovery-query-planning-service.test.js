"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyDiscoveryQueryPlanningService
} = require("../us-company/discovery-query-planning-service.js");

test("US discovery query planning service reads ledger and persists run coverage", async () => {
  const recorded = [];
  const service = createUsCompanyDiscoveryQueryPlanningService({
    store: {
      readDiscoveryQueryLedger: async () => [],
      recordDiscoveryQueryRuns: async (rows) => recorded.push(...rows)
    },
    now: () => "2026-07-19T12:00:00.000Z"
  });
  const queries = [
    { key: "generic", family: "generic", query: "generic funding" },
    { key: "sector", family: "sector", query: "sector funding" }
  ];
  assert.equal((await service.plan(queries, { limit: 2 })).length, 2);
  await service.recordRun(queries, [
    { queryKey: "generic", url: "https://example.com/a" },
    { queryKey: "generic", url: "https://example.com/b" }
  ], { newEventCountByKey: { generic: 1 } });

  assert.equal(recorded[0].resultCount, 2);
  assert.equal(recorded[0].newEventCount, 1);
  assert.equal(recorded[1].resultCount, 0);
  assert.equal(recorded[0].lastRunAt, "2026-07-19T12:00:00.000Z");
});

test("US discovery query planning preserves coverage from merged and corpus pages", async () => {
  const recorded = [];
  const service = createUsCompanyDiscoveryQueryPlanningService({
    store: { recordDiscoveryQueryRuns: async (rows) => recorded.push(...rows) },
    now: () => "2026-08-12T05:30:00.000Z"
  });
  const queries = [
    { key: "series_a", family: "round", query: "startup raises series a" },
    { key: "healthcare", family: "sector", query: "healthcare startup funding" }
  ];

  await service.recordRun(queries, [{
    queryKey: "series_a",
    queryKeys: ["series_a", "healthcare"],
    url: "https://example.com/shared"
  }, {
    query: "  HEALTHCARE   startup funding ",
    url: "https://example.com/corpus"
  }]);

  assert.equal(recorded.find((row) => row.queryKey === "series_a").resultCount, 1);
  assert.equal(recorded.find((row) => row.queryKey === "healthcare").resultCount, 2);
});
