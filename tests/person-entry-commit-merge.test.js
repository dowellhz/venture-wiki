const assert = require("node:assert/strict");
const test = require("node:test");
const { mergeCommittedPersonEntry } = require("../person/model/person-entry-commit-merge.js");

test("mergeCommittedPersonEntry preserves useful facts and combines company relations", () => {
  const merged = mergeCommittedPersonEntry({
    id: "person_existing",
    summary: "已有且更完整的人物简介。",
    sourceIds: ["source_a"],
    personProfile: {
      currentCompanies: ["甲公司"],
      companyRelations: [{ companyEntryId: "company_a", companyName: "甲公司", role: "CEO" }]
    },
    personFacts: [{ id: "fact_a", value: "已有事实" }],
    sections: { 人物简介: "已有且更完整的人物简介。" }
  }, {
    id: "person_incoming",
    summary: "暂无",
    sourceIds: ["source_b"],
    personProfile: {
      currentCompanies: ["乙公司"],
      companyRelations: [{ companyEntryId: "company_b", companyName: "乙公司", role: "董事" }]
    },
    personFacts: [{ id: "fact_b", value: "新增事实" }],
    sections: { 人物简介: "需补充材料" },
    updatedAt: "2026-08-02T00:00:00.000Z"
  });

  assert.equal(merged.summary, "已有且更完整的人物简介。");
  assert.deepEqual(merged.sourceIds, ["source_a", "source_b"]);
  assert.deepEqual(merged.personProfile.currentCompanies, ["甲公司", "乙公司"]);
  assert.deepEqual(merged.personProfile.companyRelations.map(({ companyEntryId }) => companyEntryId), ["company_a", "company_b"]);
  assert.deepEqual(merged.personFacts.map(({ id }) => id), ["fact_a", "fact_b"]);
  assert.equal(merged.sections.关联公司, "甲公司、乙公司");
  assert.match(merged.versions[0].reason, /person_incoming/);
});

test("mergeCommittedPersonEntry deduplicates the same relation and combines aliases", () => {
  const merged = mergeCommittedPersonEntry({
    personProfile: {
      companyRelations: [{
        companyEntryId: "company_a",
        companyName: "甲公司",
        role: "CEO",
        companyNames: ["甲公司"]
      }]
    }
  }, {
    personProfile: {
      companyRelations: [{
        companyEntryId: "company_a",
        companyName: "甲公司",
        role: "CEO",
        companyNames: ["Company A"],
        companyNameOptions: ["甲科技"]
      }]
    }
  });

  assert.equal(merged.personProfile.companyRelations.length, 1);
  assert.deepEqual(merged.personProfile.companyRelations[0].companyNames, ["甲公司", "Company A"]);
  assert.deepEqual(merged.personProfile.companyRelations[0].companyNameOptions, ["甲科技"]);
});
