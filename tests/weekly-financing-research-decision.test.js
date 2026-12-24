"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildResearchDecision,
  looksSeverelyTruncated
} = require("../weekly-financing/weekly-financing-research-decision.js");

test("weekly financing research decision fails closed when audit is unavailable", () => {
  const decision = buildResearchDecision({
    aiDigest: true,
    report: "完整研究正文".repeat(100),
    sources: [{ url: "https://example.com/source" }],
    quality: { ok: true, missingCitations: [] },
    factAudit: {
      auditUnavailable: true,
      issues: [],
      blockingIssues: [],
      contentIssues: [],
      warnings: ["审计不可用"]
    },
    isolatedEntities: [],
    repair: null,
    repairError: "",
    result: { threadId: "thread_1", assistantId: "odr" },
    startedAt: "2026-08-04T00:00:00.000Z",
    completedAt: "2026-08-04T00:01:00.000Z"
  });

  assert.equal(decision.finalResult.ok, false);
  assert.equal(decision.finalResult.status, "failed");
  assert.match(decision.finalResult.error, /事实审计不可用/);
  assert.equal(decision.finalResult.quality.factAudit.available, false);
});

test("weekly financing research decision recognizes severe truncation markers", () => {
  assert.equal(looksSeverelyTruncated("研究正文\n未完待续"), true);
  assert.equal(looksSeverelyTruncated("研究正文完整结束。"), false);
});
