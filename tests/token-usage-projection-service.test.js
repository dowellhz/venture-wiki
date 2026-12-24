"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createTokenUsageProjectionService,
  normalizeDays
} = require("../operations/token-usage-projection-service.js");

test("token usage projection prefers durable period, grand total and coverage readers", async () => {
  const calls = [];
  const service = createTokenUsageProjectionService({
    repository: {
      readTokenUsagePeriodAggregates: async (options) => {
        calls.push(["period", options]);
        return [{
          at: new Date().toISOString(),
          type: "问答",
          inputTokens: 4,
          outputTokens: 2,
          totalTokens: 6,
          calls: 1
        }];
      },
      readTokenUsageGrandTotals: async () => {
        calls.push(["grand"]);
        return [{ type: "问答", inputTokens: 40, outputTokens: 20, totalTokens: 60, calls: 10 }];
      },
      readTokenUsagePeriodCoverage: async (options) => {
        calls.push(["coverage", options]);
        return { complete: true, startsAt: "2026-01-01T00:00:00.000Z", requestedFrom: "2026-01-01T00:00:00.000Z" };
      }
    },
    readAuditEvents: async () => assert.fail("durable aggregates should avoid audit detail reads")
  });

  const result = await service.getSummary({ days: "30" });

  assert.equal(result.ok, true);
  assert.equal(result.days, 30);
  assert.equal(result.total.totalTokens, 6);
  assert.equal(result.grandTotal.totalTokens, 60);
  assert.equal(result.coverage.complete, true);
  assert.deepEqual(calls, [
    ["period", { days: 30 }],
    ["grand"],
    ["coverage", { days: 30 }]
  ]);
});

test("token usage projection falls back to bounded audit reads", async () => {
  let requested = null;
  const service = createTokenUsageProjectionService({
    repository: {
      readTokenUsageAuditEvents: async (options) => {
        requested = options;
        return [];
      }
    }
  });

  const result = await service.getSummary({ days: 9999 });

  assert.equal(result.days, 365);
  assert.deepEqual(requested, { days: 365, limit: 0 });
  assert.equal(normalizeDays("invalid"), 7);
  assert.equal(normalizeDays(0), 7);
  assert.equal(normalizeDays(-1), 1);
});
