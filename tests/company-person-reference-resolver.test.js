const assert = require("node:assert/strict");
const test = require("node:test");
const {
  resolveCompanyPersonReferences,
  unresolvedCompanyPersonNames
} = require("../content-relation/company-person-reference-resolver.js");

test("company person resolver links an exact structured CEO to an existing person", () => {
  const company = {
    id: "company_kling",
    type: "公司",
    title: "可灵AI",
    companyIntroData: { basicInfo: { CEO: "盖坤" } }
  };

  assert.deepEqual(unresolvedCompanyPersonNames(company), ["盖坤"]);
  assert.deepEqual(resolveCompanyPersonReferences(company, [{
    id: "person_gai",
    type: "人物",
    title: "盖坤"
  }]), [{
    personEntryId: "person_gai",
    personName: "盖坤",
    role: "CEO",
    relationType: "current_role",
    sourcePath: "companyIntroData.basicInfo.CEO"
  }]);
});

test("company person resolver fails closed for ambiguous CEO names", () => {
  const company = {
    type: "公司",
    companyIntroData: { basicInfo: { CEO: "张伟" } }
  };
  const people = [
    { id: "person_1", type: "人物", title: "张伟" },
    { id: "person_2", type: "人物", title: "张伟" }
  ];

  assert.deepEqual(resolveCompanyPersonReferences(company, people), []);
});

test("company person resolver supports explicit structured roles beyond CEO", () => {
  const company = {
    type: "公司",
    peopleLinks: [{
      personEntryId: "person_cto",
      personName: "李四",
      role: "联合创始人兼 CTO",
      relationType: "current_role"
    }]
  };

  const relations = resolveCompanyPersonReferences(company, [{
    id: "person_cto",
    type: "人物",
    title: "李四"
  }]);

  assert.equal(relations[0].role, "联合创始人兼 CTO");
  assert.equal(relations[0].sourcePath, "peopleLinks");
});
