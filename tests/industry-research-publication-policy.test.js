"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  industryResearchBlockingReasons,
  industryResearchPublicationDecision,
  normalizedReportIntegrity
} = require("../report/industry-research-publication-policy.js");

test("industry research publication policy keeps unavailable source audit non-blocking", () => {
  const decision = industryResearchPublicationDecision({
    publicPages: [],
    quality: { ok: true },
    reportIntegrity: { blocking: false },
    relevanceError: "相关性模型未返回结果"
  });

  assert.ok(decision.warnings.some((reason) => /未抓取到可核验来源/.test(reason)));
  assert.deepEqual(decision.blockingReasons, []);
  assert.ok(decision.warnings.some((reason) => /来源补充或相关性检查不可用/.test(reason)));
});

test("industry research publication policy does not block a complete report only because all pages were rejected", () => {
  const decision = industryResearchPublicationDecision({
    publicPages: [],
    quality: { ok: true },
    reportIntegrity: { blocking: false },
    relevanceError: ""
  });

  assert.equal(decision.autoPublishEligible, true);
  assert.deepEqual(decision.blockingReasons, []);
  assert.ok(decision.warnings.some((reason) => /未抓取到可核验来源/.test(reason)));
});

test("industry research publication policy retains grounded integrity failures", () => {
  const reasons = industryResearchBlockingReasons({
    publicPages: [{ url: "https://example.com", fetchStatus: "fetched" }],
    quality: { ok: true },
    reportIntegrity: {
      blocking: true,
      findings: [{ reason: "未来演进章节在半个词处中断" }]
    }
  });

  assert.deepEqual(reasons, ["未来演进章节在半个词处中断"]);
});

test("industry research publication policy blocks unresolved high-risk facts but not medium warnings", () => {
  const decision = industryResearchPublicationDecision({
    quality: { ok: true },
    reportIntegrity: { blocking: false },
    factFindings: [
      { severity: "high", reason: "净利润数字没有来源", resolved: false },
      { severity: "medium", reason: "创业案例只有单一来源", resolved: false }
    ]
  });

  assert.equal(decision.autoPublishEligible, false);
  assert.deepEqual(decision.blockingReasons, ["净利润数字没有来源"]);
  assert.ok(decision.warnings.some((reason) => /创业案例/.test(reason)));
});

test("missing report integrity audit is non-blocking when deterministic checks can run", () => {
  assert.equal(normalizedReportIntegrity(null, "# 摘要\n正文").blocking, false);
  assert.equal(normalizedReportIntegrity(null, "").blocking, false);
});
