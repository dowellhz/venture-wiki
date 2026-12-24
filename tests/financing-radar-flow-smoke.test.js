"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("financing radar flow smoke parses options", async () => {
  const { readOptions } = await import("../scripts/smoke-financing-radar-flow.mjs");

  const options = readOptions([
    "--candidate-limit", "8",
    "--run-limit", "4",
    "--min-candidates", "3"
  ], {
    WIKI_SMOKE_URL: "http://example.test/",
    WIKI_SMOKE_USERNAME: "admin",
    WIKI_SMOKE_PASSWORD: "secret"
  });

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.candidateLimit, 8);
  assert.equal(options.runLimit, 4);
  assert.equal(options.minCandidates, 3);
  assert.equal(options.username, "admin");
  assert.equal(options.password, "secret");
});

test("financing radar flow smoke accepts usable status payload", async () => {
  const { evaluateFinancingRadarStatus } = await import("../scripts/smoke-financing-radar-flow.mjs");

  const result = evaluateFinancingRadarStatus({
    ok: true,
    config: { enabled: "1" },
    schedule: { enabled: true },
    candidates: [{
      id: "candidate_1",
      companyName: "融资公司",
      status: "新公司，待入库",
      autoIngestStatus: "",
      sourceUrl: "https://example.com/news"
    }],
    runs: [{ id: "run_1" }],
    latestRun: { id: "run_1" },
    pagination: {
      candidates: { total: 5, limit: 1, hasMore: true },
      runs: { total: 1, limit: 1, hasMore: false }
    },
    metrics: { totalCandidates: 5 }
  }, { minCandidates: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.candidateCount, 1);
  assert.equal(result.totalCandidates, 5);
  assert.equal(result.latestRunId, "run_1");
  assert.equal(result.sampleCandidate.id, "candidate_1");
});

test("financing radar flow smoke rejects malformed status payload", async () => {
  const { evaluateFinancingRadarStatus } = await import("../scripts/smoke-financing-radar-flow.mjs");

  const result = evaluateFinancingRadarStatus({
    ok: false,
    candidates: [{ id: "", companyName: "", status: "" }],
    runs: null,
    pagination: { candidates: { total: 0 } },
    metrics: { totalCandidates: 0 }
  }, { minCandidates: 1 });

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /not ok/.test(failure)));
  assert.ok(result.failures.some((failure) => /runs/.test(failure)));
  assert.ok(result.failures.some((failure) => /config/.test(failure)));
  assert.ok(result.failures.some((failure) => /schedule/.test(failure)));
  assert.ok(result.failures.some((failure) => /candidate total/.test(failure)));
  assert.ok(result.failures.some((failure) => /candidate id/.test(failure)));
});
