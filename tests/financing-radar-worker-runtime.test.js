const test = require("node:test");
const assert = require("node:assert/strict");

const {
  resolveLatestFinancingRadarRunMs
} = require("../radar-company/worker-runtime.js");

test("financing radar worker runtime resolves latest persisted run time", () => {
  assert.equal(resolveLatestFinancingRadarRunMs({
    runs: [
      { id: "older", at: "2026-07-04T02:56:51.486Z" },
      { id: "newer", finishedAt: "2026-07-04T14:28:17.454Z" }
    ]
  }), Date.parse("2026-07-04T14:28:17.454Z"));
});

test("financing radar worker runtime considers latestRun metadata", () => {
  assert.equal(resolveLatestFinancingRadarRunMs({
    latestRun: { id: "latest", finishedAt: "2026-07-04T14:28:17.454Z" },
    runs: [{ id: "older", at: "2026-07-04T02:56:51.486Z" }]
  }), Date.parse("2026-07-04T14:28:17.454Z"));
});

test("financing radar worker runtime returns zero without valid run timestamps", () => {
  assert.equal(resolveLatestFinancingRadarRunMs({ runs: [{ id: "bad", at: "not-a-date" }] }), 0);
  assert.equal(resolveLatestFinancingRadarRunMs({}), 0);
});
