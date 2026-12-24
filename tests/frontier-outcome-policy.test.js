"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateFrontierOutcome } = require("../crawler/frontier-outcome-policy.js");
const { runWebCorpusFrontierJob } = require("../crawler/web-corpus-frontier-job.js");

test("frontier outcome consumes structured quality and relevance without inferring company semantics from URLs", () => {
  assert.equal(evaluateFrontierOutcome({ text: "navigation", quality: { verdict: "rejected" } }).usable, false);
  assert.equal(evaluateFrontierOutcome({ text: "other company", relevance: { relevant: false, confidence: 0.99 } }).rejected, true);
  assert.equal(evaluateFrontierOutcome({ text: "article", url: "https://shop.test/research" }).usable, true);
  assert.equal(evaluateFrontierOutcome({ text: "Rate limited", statusCode: 429 }).usable, false);
});

test("domain cooldown prevents a network attempt and preserves the URL retry budget", async () => {
  let completion;
  const result = await runWebCorpusFrontierJob({ job: { id: "j", payload: { url: "https://host.test/a", canonicalUrl: "https://host.test/a", leaseId: "lease" } },
    crawlerService: { fetchPublicPage: async () => assert.fail("cooling domain must not be fetched") },
    corpusStore: { claimDomainFetch: async () => false,
      completeFrontierCandidate: async (value) => { completion = value; } } });
  assert.equal(result.status, "domain_cooldown");
  assert.equal(completion.deferred, true);
});
