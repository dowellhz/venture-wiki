"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildLintHealthCounts } = require("../shared/wiki-lint-health.js");
const { createPostgresLintStore } = require("../storage/postgres/postgres-lint-store.js");
test("lint health uses explicit full-population counts and rejects missing observation", () => {
  assert.deepEqual(buildLintHealthCounts({ open: "3", error: 1, warn: 1, info: 1, awaitingReview: 2 }),
    { open: 3, error: 1, warn: 1, info: 1, awaitingReview: 2, score: 86 });
  assert.equal(buildLintHealthCounts({ open: 20, error: 20, warn: 0, info: 0, awaitingReview: 0 }).score, 0);
  for (const counts of [undefined, {}, { open: null }, { open: -1 }, { open: 1.5 }]) assert.throws(() => buildLintHealthCounts(counts));
});
test("lint status replaces stale scan counters without treating the returned page as the full population", async () => {
  const store = createPostgresLintStore({ query: async () => ({ rows: [{ lint_health: { score: 100, open: 0, contentFingerprint: "scan", updatedAt: "old" },
    lint_health_counts: { open: 101, error: 1, warn: 0, info: 100, awaitingReview: 3 },
    health_observed_at: "2026-09-29T00:00:00Z", health_counts_source: "findings", lint_findings: [{ id: "one" }], lint_findings_total: 104 }] }) });
  const result = await store.readLintStatus({ findingsLimit: 1 });
  assert.equal(result.lintHealth.open, 101);
  assert.equal(result.lintHealth.awaitingReview, 3);
  assert.equal(result.lintHealth.score, 0);
  assert.equal(result.lintHealth.contentFingerprint, "scan");
  assert.equal(result.lintHealth.observedAt, "2026-09-29T00:00:00.000Z");
  assert.equal(result.lintFindings.length, 1);
  assert.equal(result.lintPage.findings.total, 104);
});
test("lint status missing or failed aggregate cannot masquerade as healthy zero", async () => {
  await assert.rejects(createPostgresLintStore({ query: async () => ({ rows: [] }) }).readLintStatus(), /Invalid lint health count/);
  await assert.rejects(createPostgresLintStore({ query: async () => { throw new Error("database down"); } }).readLintStatus(), /database down/);
});
