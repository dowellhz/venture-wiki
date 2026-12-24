const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PERSON_DERIVED_CODES,
  normalizePersonDerivedEntry
} = require("../person/person-derived-legacy-normalizer.js");

test("person derived legacy normalizer blocks invalid facts", () => {
  const result = normalizePersonDerivedEntry({
    type: "人物",
    title: "张三",
    personFacts: "bad"
  });

  assert.equal(result.issues[0].code, PERSON_DERIVED_CODES.FACTS_INVALID);
  assert.equal(result.issues[0].severity, "blocking");
  assert.deepEqual(result.patch, {});
});

test("person derived legacy normalizer rebuilds missing profile from accepted role facts", () => {
  const result = normalizePersonDerivedEntry({
    type: "人物",
    title: "张三",
    personFacts: [{
      factType: "current_role",
      status: "accepted",
      value: {
        role: "CEO",
        organization: "测试科技",
        companyEntryId: "entry_company"
      }
    }],
    personProfile: null,
    sections: {}
  });

  assert.equal(result.value.personProfile.currentCompanies.includes("测试科技"), true);
  assert.match(result.value.sections.关联公司, /测试科技/);
  assert.equal(result.repairs.some((repair) => repair.code === PERSON_DERIVED_CODES.PROFILE_MISSING), true);
  assert.equal(result.repairs.some((repair) => repair.code === PERSON_DERIVED_CODES.SECTION_RELATED_COMPANY_STALE), true);
});

test("person derived legacy normalizer ignores profile object key order", () => {
  const result = normalizePersonDerivedEntry({
    type: "人物",
    title: "张三",
    personFacts: [{
      factType: "current_role",
      status: "accepted",
      value: {
        role: "CEO",
        organization: "测试科技",
        companyEntryId: "entry_company"
      }
    }],
    personProfile: {
      currentCompanies: ["测试科技"],
      companyRelations: [{
        role: "CEO",
        companyId: "entry_company",
        companyName: "测试科技",
        relationType: "current_role",
        companyEntryId: "entry_company"
      }],
      workHistory: [{
        role: "CEO",
        period: "当前任职",
        endDate: "",
        location: "",
        isCurrent: true,
        sourceUrl: "",
        startDate: "",
        sourceName: "",
        sourceType: "",
        description: "",
        organization: "测试科技",
        employmentType: ""
      }]
    },
    sections: { 关联公司: "测试科技" }
  });

  assert.equal(result.repairs.some((repair) => repair.code === PERSON_DERIVED_CODES.COMPANY_RELATIONS_STALE), false);
  assert.equal(result.patch.personProfile, undefined);
});

test("person derived legacy normalizer ignores non-person entries", () => {
  const entry = { type: "公司", title: "测试科技" };
  const result = normalizePersonDerivedEntry(entry);

  assert.equal(result.value, entry);
  assert.deepEqual(result.patch, {});
});
