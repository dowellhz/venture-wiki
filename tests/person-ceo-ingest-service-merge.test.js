const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonCeoIngestService } = require("../person/ceo/person-ceo-ingest-service.js");

test("person CEO ingest does not merge same-name people across unrelated companies", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "person_existing",
      type: "人物",
      title: "张三",
      status: "已发布",
      personProfile: {
        currentCompanies: ["深蓝应用"],
        companyRelations: [{ companyName: "深蓝应用", companyNames: ["深蓝应用"] }]
      },
      sections: { 关联公司: "深蓝应用" },
      personFacts: [],
      evidence: []
    }]
  };
  const company = {
    id: "company_1",
    type: "公司",
    title: "蓝海智能",
    status: "已发布",
    companyIntroData: { basicInfo: { CEO: "张三", 公司名称: "蓝海智能科技有限公司" } },
    sections: {}
  };

  service.upsertCeoPersonsForCompany(state, company);

  const people = state.entries.filter((entry) => entry.type === "人物" && entry.title === "张三");
  assert.equal(people.length, 2);
  assert.equal(people.some((person) => person.personProfile.currentCompanies.includes("深蓝应用")), true);
  assert.equal(people.some((person) => person.personProfile.currentCompanies.includes("蓝海智能")), true);
});

test("person CEO ingest merges same-name person when company alias overlaps", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "person_existing",
      type: "人物",
      title: "张三",
      status: "已发布",
      personProfile: {
        currentCompanies: ["蓝海智能科技有限公司"],
        companyRelations: [{ companyName: "蓝海智能科技有限公司", companyNames: ["蓝海智能科技有限公司"] }]
      },
      sections: { 关联公司: "蓝海智能科技有限公司" },
      personFacts: [],
      evidence: []
    }]
  };
  const company = {
    id: "company_1",
    type: "公司",
    title: "蓝海智能",
    status: "已发布",
    companyAliases: ["蓝海智能科技有限公司"],
    companyIntroData: { basicInfo: { CEO: "张三", 公司名称: "蓝海智能科技有限公司" } },
    sections: {}
  };

  service.upsertCeoPersonsForCompany(state, company);

  const people = state.entries.filter((entry) => entry.type === "人物" && entry.title === "张三");
  assert.equal(people.length, 1);
  assert.match(people[0].sections.关联公司, /蓝海智能/);
  assert.equal(people[0].personFacts.some((fact) => fact.factType === "current_role"), true);
});

test("person CEO ingest enriches existing person with richer CEO biography", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "person_existing",
      type: "人物",
      title: "孙天祥",
      status: "已发布",
      summary: "孙天祥现任Analemma CEO。",
      companyIntro: "",
      personProfile: {
        profileText: "孙天祥现任Analemma CEO。",
        currentCompanies: ["Analemma"],
        companyRelations: [{ companyName: "Analemma", companyNames: ["Analemma"] }]
      },
      sections: { 人物简介: "孙天祥现任Analemma CEO。", 关联公司: "Analemma" },
      personFacts: [],
      evidence: []
    }]
  };
  const company = {
    id: "company_1",
    type: "公司",
    title: "Analemma",
    status: "已发布",
    companyIntroData: { basicInfo: { CEO: "孙天祥", 公司名称: "Analemma" } },
    sections: {
      CEO: "孙天祥，复旦大学自然语言处理博士，2024年毕业，现任Analemma创始人兼首席执行官。曾任上海创智学院助理教授，主导MOSS大模型研发。"
    }
  };

  service.upsertCeoPersonsForCompany(state, company);

  const people = state.entries.filter((entry) => entry.type === "人物" && entry.title === "孙天祥");
  assert.equal(people.length, 1);
  assert.equal(people[0].companyIntro, "");
  assert.match(people[0].personProfile.profileText, /复旦大学自然语言处理博士/);
  assert.match(people[0].sections.人物简介, /主导MOSS大模型研发/);
  assert.doesNotMatch(people[0].sections.工作经历, /上海创智学院 · 助理教授/);
  assert.doesNotMatch(people[0].sections.教育经历, /复旦大学/);
  assert.equal(people[0].personFacts.some((fact) => fact.factType === "education" && fact.status === "accepted"), false);
  assert.equal(people[0].personFacts.some((fact) => fact.factType === "work_experience" && fact.normalizedValue?.organization === "上海创智学院"), false);
});
