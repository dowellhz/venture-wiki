const assert = require("node:assert/strict");
const test = require("node:test");
const { summarizeClaims, summarizeEntryClaims } = require("../shared/claim-summary-service.js");

test("claim summary counts statuses and source coverage", () => {
  const summary = summarizeClaims([
    { claimType: "company_field", fieldKey: "摘要", status: "accepted", sourceRefs: [{ sourceId: "src1" }] },
    { claimType: "company_field", fieldKey: "融资历史", status: "pending", sourceRefs: [] },
    { claimType: "company_field", fieldKey: "CEO", status: "conflicted", sourceRefs: [{ sourceId: "src2" }] },
    { claimType: "company_field", fieldKey: "风险", status: "rejected", sourceRefs: [] }
  ]);

  assert.equal(summary.total, 4);
  assert.equal(summary.accepted, 1);
  assert.equal(summary.pending, 1);
  assert.equal(summary.conflicted, 1);
  assert.equal(summary.rejected, 1);
  assert.equal(summary.withSources, 2);
  assert.equal(summary.withoutSources, 2);
  assert.equal(summary.coverageRatio, 0.5);
  assert.equal(summary.reviewRequired, true);
  assert.equal(summary.byField["融资历史"], 1);
});

test("claim summary reports clean accepted claims as no review required", () => {
  const summary = summarizeClaims([
    { claimType: "current_role", fieldKey: "current_role", status: "accepted", sourceRefs: [{ evidenceId: "e1" }] }
  ]);

  assert.equal(summary.reviewRequired, false);
  assert.equal(summary.coverageRatio, 1);
});

test("entry claim summary keeps entry identity", () => {
  const summary = summarizeEntryClaims({
    id: "entry_1",
    title: "蓝海智能",
    type: "公司",
    claims: [{ claimType: "company_field", status: "accepted", sourceRefs: [{ sourceId: "src1" }] }]
  });

  assert.equal(summary.entryId, "entry_1");
  assert.equal(summary.title, "蓝海智能");
  assert.equal(summary.claims.total, 1);
});

test("claim summary normalizes aliases missing values and invalid collections", () => {
  assert.deepEqual(summarizeClaims("bad"), {
    total: 0,
    accepted: 0,
    pending: 0,
    conflicted: 0,
    rejected: 0,
    withSources: 0,
    withoutSources: 0,
    byType: {},
    byField: {},
    coverageRatio: 0,
    reviewRequired: false
  });
  const summary = summarizeClaims([
    null,
    { status: "verified", sourceRefs: "bad" },
    { status: "single", claimType: "", fieldKey: "" },
    { status: "conflict", claimType: "fact" },
    { status: "blocked", sourceRefs: [{}] },
    { status: "unknown" }
  ]);
  assert.equal(summary.accepted, 2);
  assert.equal(summary.conflicted, 1);
  assert.equal(summary.rejected, 1);
  assert.equal(summary.pending, 2);
  assert.equal(summary.byType.unknown, 5);
  assert.equal(summary.byField.fact, 1);
});

test("entry claim summary tolerates missing entry identity", () => {
  assert.deepEqual(summarizeEntryClaims(null), {
    entryId: "",
    title: "",
    type: "",
    claims: summarizeClaims([])
  });
});
