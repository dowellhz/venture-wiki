const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../person/model/person-fact-model.js");

test("person fact model keeps seeded current company from AI organization pollution", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const entry = {
    id: "person_1",
    type: "人物",
    title: "都大龙",
    personProfile: {
      currentCompanies: ["章鱼动力"],
      companyRelations: [{ companyEntryId: "company_1", companyName: "章鱼动力", role: "创始人兼CEO" }]
    },
    personFacts: [
      model.buildFact({
        personId: "person_1",
        factType: "current_role",
        status: "accepted",
        value: {
          rawOrganization: "章鱼动力（SynapX）",
          canonicalOrganization: "章鱼动力",
          organizationType: "company",
          organization: "章鱼动力",
          resolvedCompanyName: "章鱼动力",
          entityResolutionStatus: "resolved",
          matchesContextCompany: true,
          role: "创始人兼CEO",
          sourceType: "media"
        },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "current_role",
        status: "rejected",
        value: {
          rawOrganization: "SynapX",
          canonicalOrganization: "SynapX",
          organizationType: "alias",
          organization: "",
          entityResolutionStatus: "rejected",
          entityRejectReason: "unresolved_current_company",
          role: "创始人兼CEO",
          sourceType: "media"
        },
        evidenceIds: ["evidence_2"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "current_role",
        status: "rejected",
        value: {
          rawOrganization: "章鱼动力提出世界模型三阶段演进路线",
          canonicalOrganization: "",
          organizationType: "headline",
          organization: "",
          entityResolutionStatus: "rejected",
          entityRejectReason: "organization_type_headline",
          role: "创始人兼CEO",
          sourceType: "media"
        },
        evidenceIds: ["evidence_3"]
      })
    ],
    sections: {}
  };
  const headlineFact = entry.personFacts.find((fact) => String(fact.value.rawOrganization || "").includes("世界模型"));

  const sections = model.buildSectionsFromFacts(entry);
  const profile = model.updateProfileFromFacts({ ...entry, sections });

  assert.equal(headlineFact.normalizedValue.organization, "");
  assert.equal(headlineFact.normalizedValue.rawOrganization, "章鱼动力提出世界模型三阶段演进路线");
  assert.deepEqual(profile.currentCompanies, ["章鱼动力"]);
  assert.deepEqual(profile.companyRelations.map((relation) => relation.companyName), ["章鱼动力"]);
  assert.match(sections.人物摘要, /都大龙现任章鱼动力 创始人兼CEO/);
  assert.doesNotMatch(sections.人物摘要, /SynapX|世界模型/);
  assert.doesNotMatch(sections.当前任职, /SynapX|世界模型/);
});

test("person fact model dedupes current CEO work and keeps it out of projects", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const entry = {
    id: "person_1",
    type: "人物",
    title: "马茜",
    personFacts: [
      model.buildFact({
        personId: "person_1",
        factType: "work_experience",
        status: "accepted",
        value: { organization: "茵诺医药", role: "创始人兼 CEO", period: "当前任职", isCurrent: true },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "work_experience",
        status: "accepted",
        value: { organization: "茵诺医药", role: "创始人兼 CEO", period: "当前任职", isCurrent: true },
        evidenceIds: ["evidence_2"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "current_role",
        status: "accepted",
        value: { organization: "茵诺医药", role: "创始人兼 CEO", isCurrent: true },
        evidenceIds: ["evidence_1"]
      })
    ],
    sections: {}
  };

  const sections = model.buildSectionsFromFacts(entry);

  assert.equal((sections.工作经历.match(/茵诺医药 · 创始人兼 CEO · 当前任职/g) || []).length, 1);
  assert.equal(sections["创业/项目经历"], "待补充");
});

test("person fact model marks and merges current roles for the same organization", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const entry = {
    id: "person_1",
    type: "人物",
    title: "陈天润",
    personFacts: [
      model.buildFact({
        personId: "person_1",
        factType: "current_role",
        status: "accepted",
        value: { organization: "魔芯科技", role: "CEO" },
        evidenceIds: ["evidence_1"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "work_experience",
        status: "accepted",
        value: { organization: "魔芯科技", role: "创始人", isCurrent: true },
        evidenceIds: ["evidence_2"]
      }),
      model.buildFact({
        personId: "person_1",
        factType: "work_experience",
        status: "accepted",
        value: { organization: "美国礼来公司", role: "市场部负责人" },
        evidenceIds: ["evidence_3"]
      })
    ],
    sections: {}
  };

  const sections = model.buildSectionsFromFacts(entry);

  assert.match(sections.当前任职, /魔芯科技 · CEO · 当前任职/);
  assert.match(sections.工作经历, /魔芯科技 · 创始人兼 CEO · 当前任职/);
  assert.equal((sections.工作经历.match(/魔芯科技/g) || []).length, 1);
  assert.match(sections.工作经历, /美国礼来公司 · 市场部负责人/);
});

test("person fact model lets current facts override stale company relations", () => {
  const model = create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const entry = {
    id: "person_1",
    type: "人物",
    title: "都大龙",
    personProfile: {
      companyRelations: [
        { companyEntryId: "company_1", companyName: "章鱼动力", role: "联合创始人兼 CEO", relationType: "current_role" }
      ]
    },
    personFacts: [
      model.buildFact({
        personId: "person_1",
        factType: "current_role",
        status: "accepted",
        value: { organization: "章鱼动力", resolvedCompanyName: "章鱼动力", role: "创始人兼CEO", isCurrent: true },
        evidenceIds: ["evidence_1"]
      })
    ],
    sections: {}
  };

  const profile = model.updateProfileFromFacts(entry);

  assert.deepEqual(profile.companyRelations.map((relation) => [relation.companyName, relation.role]), [
    ["章鱼动力", "创始人兼CEO"]
  ]);
});
