const assert = require("node:assert/strict");
const test = require("node:test");
const {
  claimsFromCompanyFieldEvidence,
  claimsFromPersonFacts,
  dedupeSourceRefs,
  normalizeClaim
} = require("../shared/fact-claim-model.js");

test("fact claim model converts company field evidence to claims", () => {
  const entry = {
    id: "entry_1",
    type: "公司",
    title: "蓝海智能",
    summary: "蓝海智能是一家 AI 医疗公司。",
    sections: { 团队: "公司 CEO 为张三。" }
  };
  const claims = claimsFromCompanyFieldEvidence(entry, [{
    fieldKey: "团队",
    fieldLabel: "团队",
    status: "verified",
    sources: [
      { sourceId: "src_1", sourceTitle: "官网", quote: "公司 CEO 为张三。", sourceTrust: "official_page" },
      { sourceId: "src_1", sourceTitle: "官网", quote: "公司 CEO 为张三。", sourceTrust: "official_page" }
    ]
  }]);

  assert.equal(claims.length, 1);
  assert.equal(claims[0].entityId, "entry_1");
  assert.equal(claims[0].entityType, "公司");
  assert.equal(claims[0].claimType, "company_field");
  assert.equal(claims[0].fieldKey, "团队");
  assert.equal(claims[0].value, "公司 CEO 为张三。");
  assert.equal(claims[0].status, "accepted");
  assert.equal(claims[0].sourceRefs.length, 1);
  assert.equal(claims[0].sourceRefs[0].sourceId, "src_1");
});

test("fact claim model converts person facts and evidence to claims", () => {
  const entry = {
    id: "person_1",
    type: "人物",
    title: "张三",
    evidence: [{
      id: "evidence_1",
      sourceType: "career_profile",
      sourceName: "公开履历",
      url: "https://example.com/profile",
      excerpt: "张三现任蓝海智能 CEO。",
      metadata: { claimPath: "profile.current_role" }
    }],
    personFacts: [{
      id: "fact_1",
      personId: "person_1",
      factType: "current_role",
      status: "accepted",
      confidence: 0.82,
      normalizedValue: { organization: "蓝海智能", role: "CEO" },
      evidenceIds: ["evidence_1"]
    }]
  };

  const claims = claimsFromPersonFacts(entry);

  assert.equal(claims.length, 1);
  assert.equal(claims[0].id, "fact_1");
  assert.equal(claims[0].entityType, "人物");
  assert.equal(claims[0].claimType, "current_role");
  assert.deepEqual(claims[0].value, { organization: "蓝海智能", role: "CEO" });
  assert.equal(claims[0].status, "accepted");
  assert.equal(claims[0].sourceRefs[0].evidenceId, "evidence_1");
  assert.equal(claims[0].sourceRefs[0].claimPath, "profile.current_role");
});

test("fact claim model dedupes source refs by stable source and quote", () => {
  const refs = dedupeSourceRefs([
    { sourceId: "src_1", quote: "同一句证据" },
    { sourceId: "src_1", quote: "同一句证据" },
    { sourceId: "src_1", quote: "另一句证据" }
  ]);

  assert.equal(refs.length, 2);
});

test("normalizeClaim creates stable ids and normalizes statuses", () => {
  const claim = normalizeClaim({
    entityId: "entry_1",
    entityType: "公司",
    claimType: "company_field",
    fieldKey: "融资历史",
    value: "完成 B 轮融资。",
    status: "conflict",
    sourceRefs: [{ sourceId: "src_1", quote: "完成 B 轮融资。" }]
  });

  assert.match(claim.id, /^claim_/);
  assert.equal(claim.status, "conflicted");
  assert.equal(claim.confidence, 0.5);
});

test("adding a locator does not change the stable identity of an existing claim", () => {
  const input = {
    entityId: "entry_1",
    entityType: "公司",
    claimType: "company_field",
    fieldKey: "融资历史",
    value: "完成 B 轮融资。",
    sourceRefs: [{ sourceId: "src_1", quote: "完成 B 轮融资。" }]
  };

  const withoutLocator = normalizeClaim(input);
  const withLocator = normalizeClaim({
    ...input,
    sourceRefs: [{
      ...input.sourceRefs[0],
      locator: { type: "pdf-page", pageNumber: 7 }
    }]
  });

  assert.equal(withLocator.id, withoutLocator.id);
});
