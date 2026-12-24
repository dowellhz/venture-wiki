"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("profile company ingest helpers build financing radar payload", async () => {
  const { buildPayload, parseArgs } = await import("../scripts/profile-company-ingest-helpers.mjs");
  const args = parseArgs(["--company", "测试公司", "--url", "https://example.com/news", "--text", "自定义材料"]);

  const payload = buildPayload({
    companyName: args.company,
    sourceUrl: args.url,
    args
  });

  assert.equal(payload.companyName, "测试公司");
  assert.equal(payload.entryType, "公司");
  assert.equal(payload.materials[0].text, "自定义材料");
  assert.equal(payload.materials[0].sourceUrl, "https://example.com/news");
  assert.equal(payload.autoApprove, false);
});

test("profile company ingest helpers summarize timings by duration and operation", async () => {
  const { formatMs, summarizeTimings } = await import("../scripts/profile-company-ingest-helpers.mjs");

  const summary = summarizeTimings([
    { eventType: "model", operation: "analyze", durationMs: 1200 },
    { eventType: "crawler", operation: "fetch", durationMs: 30 },
    { eventType: "model", operation: "analyze", durationMs: 800 }
  ]);

  assert.equal(summary.topEvents[0].durationMs, 1200);
  assert.deepEqual(summary.byOperation[0], {
    key: "model:analyze",
    count: 2,
    totalMs: 2000,
    maxMs: 1200
  });
  assert.equal(formatMs(30), "30ms");
  assert.equal(formatMs(1200), "1.2s");
});
