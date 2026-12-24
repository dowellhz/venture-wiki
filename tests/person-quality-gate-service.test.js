const assert = require("node:assert/strict");
const test = require("node:test");
const { evaluatePersonFacts } = require("../person/quality/person-quality-gate-service.js");

test("person quality gate accepts strong company-context facts", () => {
  const result = evaluatePersonFacts({
    personName: "孙天祥",
    companyAliases: ["Analemma"],
    evidence: [{
      id: "evidence_1",
      sourceType: "media",
      sourceName: "公开报道",
      title: "孙天祥 Analemma CEO",
      excerpt: "孙天祥现任Analemma创始人兼 CEO。",
      usagePolicy: "extractable"
    }],
    facts: [{
      id: "fact_1",
      factType: "current_role",
      status: "accepted",
      value: { organization: "Analemma", role: "创始人兼 CEO", isCurrent: true },
      normalizedValue: { organization: "Analemma", role: "创始人兼 CEO", isCurrent: true },
      evidenceIds: ["evidence_1"]
    }]
  });

  assert.equal(result.accepted.length, 1);
  assert.equal(result.skipped.length, 0);
  assert.equal(result.conflicted.length, 0);
});

test("person quality gate skips weak or blocked sources without pending facts", () => {
  const result = evaluatePersonFacts({
    personName: "马茜",
    companyAliases: ["茵诺医药"],
    evidence: [{
      id: "evidence_1",
      sourceType: "career_profile",
      title: "马茜 - 公开履历",
      excerpt: "马茜 茵诺医药 CEO",
      usagePolicy: "link_only",
      meta: { fetchStatus: "blocked_login" }
    }],
    facts: [{
      id: "fact_1",
      factType: "current_role",
      value: { organization: "茵诺医药", role: "CEO" },
      normalizedValue: { organization: "茵诺医药", role: "CEO" },
      evidenceIds: ["evidence_1"]
    }]
  });

  assert.equal(result.accepted.length, 0);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.conflicted.length, 0);
});

test("person quality gate sends risk facts to conflicted", () => {
  const result = evaluatePersonFacts({
    personName: "张三",
    companyAliases: ["测试公司"],
    evidence: [{
      id: "evidence_1",
      sourceType: "media",
      title: "张三 测试公司",
      excerpt: "张三 测试公司 风险事件",
      usagePolicy: "extractable"
    }],
    facts: [{
      id: "fact_1",
      factType: "risk",
      value: { event: "风险事件" },
      normalizedValue: { event: "风险事件" },
      evidenceIds: ["evidence_1"]
    }]
  });

  assert.equal(result.accepted.length, 0);
  assert.equal(result.skipped.length, 0);
  assert.equal(result.conflicted.length, 1);
});
