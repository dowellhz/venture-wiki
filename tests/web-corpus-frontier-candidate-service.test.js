"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createWebCorpusFrontierCandidateService,
  scoreFrontierCandidate
} = require("../crawler/web-corpus-frontier-candidate-service.js");

test("web corpus frontier records only validated, unfetched, host-bounded candidates", async () => {
  const batches = [];
  const service = createWebCorpusFrontierCandidateService({
    validatePublicUrl: async (url) => url.includes("blocked")
      ? { ok: false, error: "private" }
      : { ok: true, url },
    persistCandidates: async (items) => { batches.push(items); return items; },
    now: () => "2026-08-01T00:00:00.000Z",
    maxPerHost: 1
  });
  const result = await service.recordSearchCandidates({
    pages: [
      { url: "https://example.com/a", title: "A", rank: 1 },
      { url: "https://example.com/b", title: "B", rank: 2 },
      { url: "http://blocked.test/private", title: "Blocked" },
      { url: "https://other.test/full", rawText: "already fetched" },
      { url: "https://other.test/new", title: "New", intent: "官网" }
    ],
    query: "测试公司 官网",
    intent: "公司资料",
    context: { jobId: "job_1", actor: "test" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.recorded, 2);
  assert.deepEqual(batches[0].map((item) => item.canonicalUrl), [
    "https://example.com/a",
    "https://other.test/new"
  ]);
  assert.equal(batches[0][0].originTask, "job_1");
  assert.equal(batches[0][0].maxAttempts, 3);
});

test("web corpus frontier priority rewards rank and field relevance", () => {
  assert.equal(
    scoreFrontierCandidate({ rank: 1, title: "官方 CEO 资料", intent: "官网" }),
    115
  );
  assert.equal(scoreFrontierCandidate({ rank: 5 }, 4), 60);
});
