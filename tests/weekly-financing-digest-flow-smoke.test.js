"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("weekly financing digest smoke parses options", async () => {
  const { readOptions } = await import("../scripts/smoke-weekly-financing-digest-flow.mjs");

  const options = readOptions([
    "--limit", "7",
    "--min-digests", "2",
    "--min-events", "5"
  ], {
    WIKI_SMOKE_URL: "http://example.test/",
    WIKI_SMOKE_USERNAME: "admin",
    WIKI_SMOKE_PASSWORD: "secret"
  });

  assert.equal(options.baseUrl, "http://example.test");
  assert.equal(options.limit, 7);
  assert.equal(options.minDigests, 2);
  assert.equal(options.minEvents, 5);
  assert.equal(options.username, "admin");
  assert.equal(options.password, "secret");
});

test("weekly financing digest smoke accepts usable status payload", async () => {
  const { evaluateWeeklyFinancingDigestStatus } = await import("../scripts/smoke-weekly-financing-digest-flow.mjs");

  const result = evaluateWeeklyFinancingDigestStatus({
    ok: true,
    digests: [{
      id: "weekly_2026-07-04",
      from: "2026-06-28",
      to: "2026-07-04",
      title: "国内与海外融资周报",
      eventCount: 16,
      email: { status: "draft" },
      research: { status: "completed" },
      outputDir: "/tmp/weekly"
    }],
    subscriptions: [],
    subscriptionCount: 0
  }, { minDigests: 1, minEvents: 10 });

  assert.equal(result.ok, true);
  assert.equal(result.digestCount, 1);
  assert.equal(result.totalEvents, 16);
  assert.equal(result.sampleDigest.id, "weekly_2026-07-04");
});

test("weekly financing digest smoke rejects empty or malformed status payload", async () => {
  const { evaluateWeeklyFinancingDigestStatus } = await import("../scripts/smoke-weekly-financing-digest-flow.mjs");

  const result = evaluateWeeklyFinancingDigestStatus({
    ok: false,
    digests: [{
      id: "",
      from: "",
      to: "",
      eventCount: 0,
      outputDir: ""
    }],
    subscriptions: null
  }, { minDigests: 2, minEvents: 1 });

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /not ok/.test(failure)));
  assert.ok(result.failures.some((failure) => /digest count/.test(failure)));
  assert.ok(result.failures.some((failure) => /event count/.test(failure)));
  assert.ok(result.failures.some((failure) => /id is missing/.test(failure)));
  assert.ok(result.failures.some((failure) => /subscriptions/.test(failure)));
});
