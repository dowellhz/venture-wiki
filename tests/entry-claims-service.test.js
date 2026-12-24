const assert = require("node:assert/strict");
const test = require("node:test");
const { attachEntryClaims, rebuildEntryClaims } = require("../entry/entry-claims-service.js");

test("entry claims service rebuilds company claims from field evidence", () => {
  const entry = {
    id: "entry_1",
    type: "公司",
    title: "蓝海智能",
    sections: { 团队: "公司 CEO 为张三。" },
    fieldEvidence: [{
      fieldKey: "团队",
      fieldLabel: "团队",
      status: "verified",
      sources: [{ sourceId: "src_1", quote: "公司 CEO 为张三。" }]
    }]
  };

  const claims = rebuildEntryClaims(entry);

  assert.equal(claims.length, 1);
  assert.equal(claims[0].entityId, "entry_1");
  assert.equal(claims[0].fieldKey, "团队");
  assert.equal(claims[0].sourceRefs[0].sourceId, "src_1");
});

test("entry claims service rebuilds person claims from facts", () => {
  const entry = {
    id: "person_1",
    type: "人物",
    evidence: [{ id: "evidence_1", sourceName: "公开履历", excerpt: "张三现任 CEO。" }],
    personFacts: [{
      id: "fact_1",
      factType: "current_role",
      status: "accepted",
      value: { organization: "蓝海智能", role: "CEO" },
      evidenceIds: ["evidence_1"]
    }]
  };

  const claims = rebuildEntryClaims(entry);

  assert.equal(claims.length, 1);
  assert.equal(claims[0].id, "fact_1");
  assert.equal(claims[0].entityType, "人物");
  assert.equal(claims[0].sourceRefs[0].evidenceId, "evidence_1");
});

test("entry claims service attaches and clears claims in place", () => {
  const company = {
    id: "entry_1",
    type: "公司",
    fieldEvidence: [{ fieldKey: "摘要", fieldLabel: "摘要", status: "weak", sources: [] }]
  };
  attachEntryClaims(company);
  assert.equal(company.claims.length, 1);
  assert.equal(company.claimSummary.total, 1);
  assert.equal(company.claimSummary.withoutSources, 1);

  const industry = { id: "industry_1", type: "行业", claims: [{ id: "old" }], claimSummary: { total: 1 } };
  attachEntryClaims(industry);
  assert.equal(Object.prototype.hasOwnProperty.call(industry, "claims"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(industry, "claimSummary"), false);
});
