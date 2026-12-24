const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonCeoIngestService } = require("../person/ceo/person-ceo-ingest-service.js");

test("person CEO ingest creates published person from company CEO", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_")}`
  });
  const state = {
    entries: [{
      id: "company_1",
      type: "公司",
      title: "蓝海智能",
      status: "已发布",
      summary: "AI 公司",
      companyAliases: ["蓝海智能科技有限公司"],
      companyIntroData: { basicInfo: { CEO: "张三", 公司名称: "蓝海智能科技有限公司" } },
      sections: { 投资领域: "AI与智能化：大模型" }
    }]
  };

  const result = service.upsertCeoPersonsForCompany(state, state.entries[0]);

  assert.equal(result.changed, true);
  const person = state.entries.find((entry) => entry.type === "人物");
  assert.equal(person.status, "已发布");
  assert.equal(person.title, "张三");
  assert.deepEqual(person.personProfile.currentCompanies, ["蓝海智能"]);
  assert.match(person.sections.工作经历, /蓝海智能 · CEO · 当前任职/);
  assert.equal(person.personFacts.some((fact) => fact.factType === "current_role"), true);
});

test("person CEO ingest does not parse prose slashes as categories", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    companyTaxonomy: [{ level1: "半导体与硬件", level2: ["AR/VR", "光学模组"] }],
    entries: [{
      id: "person_existing",
      type: "人物",
      title: "李伟",
      status: "已发布",
      personProfile: {
        currentCompanies: ["理湃光晶"],
        companyRelations: [{ companyName: "理湃光晶" }],
        industryCategories: [
          {
            level1: "是目前国内少有的拥有几何光波导模组知识产权布局的公司。 2. 公司基本信息 公司名称",
            level2: "理湃光晶 成立时间 / 2012年 CEO / 李伟"
          }
        ]
      },
      sections: { 关联公司: "理湃光晶" },
      personFacts: [],
      evidence: []
    }]
  };
  const company = {
    id: "company_1",
    type: "公司",
    title: "理湃光晶",
    status: "已发布",
    companyIntroData: { basicInfo: { CEO: "李伟", 公司名称: "理湃光晶", 所属行业: "半导体与硬件 / AR/VR" } },
    summary: "理湃光晶是AR近眼显示模组供应商。",
    companyIntro: "公司名称 / 理湃光晶 成立时间 / 2012年 CEO / 李伟 经营进展 / 产品已交付。"
  };

  service.upsertCeoPersonsForCompany(state, company);

  const person = state.entries.find((entry) => entry.id === "person_existing");
  assert.deepEqual(person.personProfile.industryCategories, [
    { level1: "半导体与硬件", level2: "AR/VR" }
  ]);
  assert.equal(person.sections.行业分类, "半导体与硬件 / AR/VR");
});

test("person CEO ingest uses AI-provided CEO name from a long CEO biography", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "company_1",
      type: "公司",
      title: "Analemma",
      status: "已发布",
      companyIntroData: {
        basicInfo: {
          CEO: "孙天祥，复旦大学自然语言处理博士，2024年毕业，现任Analemma创始人兼首席执行官。"
        }
      },
      sections: {}
    }]
  };

  const result = service.upsertCeoPersonsForCompany(state, state.entries[0], { ceoNames: ["孙天祥"] });

  assert.equal(result.changed, true);
  const people = state.entries.filter((entry) => entry.type === "人物");
  assert.equal(people.length, 1);
  assert.equal(people[0].title, "孙天祥");
  assert.equal(people[0].companyIntro, "");
  assert.match(people[0].personProfile.profileText, /复旦大学自然语言处理博士/);
  assert.match(people[0].sections.人物简介, /现任Analemma创始人兼首席执行官/);
  assert.doesNotMatch(people[0].sections.教育经历, /复旦大学/);
  assert.equal(people[0].personFacts.some((fact) => fact.factType === "education"), false);
});

test("person CEO ingest does not guess names from long CEO biography without AI result", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = { entries: [] };
  const company = {
    id: "company_deepseek",
    type: "公司",
    title: "DeepSeek",
    status: "已发布",
    companyIntroData: { basicInfo: { CEO: "" } },
    sections: {
      CEO: "梁文锋，浙江大学电子工程学系毕业，在校期间研究数据分析，现任 DeepSeek 创始人兼 CEO。坚持AI技术开源。"
    }
  };

  service.upsertCeoPersonsForCompany(state, company);

  const people = state.entries.filter((entry) => entry.type === "人物");
  assert.deepEqual(people.map((person) => person.title), []);
});

test("person CEO ingest creates person from AI name while preserving long CEO profile text", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = { entries: [] };
  const company = {
    id: "company_deepseek",
    type: "公司",
    title: "DeepSeek",
    status: "已发布",
    companyIntroData: { basicInfo: { CEO: "" } },
    sections: {
      CEO: "梁文锋，浙江大学电子工程学系毕业，在校期间研究数据分析，现任 DeepSeek 创始人兼 CEO。坚持AI技术开源。"
    }
  };

  service.upsertCeoPersonsForCompany(state, company, { ceoNames: ["梁文锋"] });

  const people = state.entries.filter((entry) => entry.type === "人物");
  assert.deepEqual(people.map((person) => person.title), ["梁文锋"]);
  assert.match(people[0].sections.人物简介, /浙江大学电子工程学系毕业/);
});

test("person CEO ingest does not regex-extract education and timeline career from founding team bio", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "person_existing",
      type: "人物",
      title: "顾嘉唯",
      status: "已发布",
      summary: "顾嘉唯现任灵宇宙 CEO。",
      personProfile: {
        currentCompanies: ["灵宇宙"],
        companyRelations: [{ companyName: "灵宇宙", companyNames: ["灵宇宙"] }]
      },
      sections: { 关联公司: "灵宇宙" },
      personFacts: [{
        id: "fact_bad_school",
        personId: "person_existing",
        factType: "education",
        status: "accepted",
        value: { school: "后被保送清华大学", degree: "硕士" },
        normalizedValue: { school: "后被保送清华大学", degree: "硕士" },
        evidenceIds: []
      }],
      evidence: []
    }, {
      id: "company_ling",
      type: "公司",
      title: "灵宇宙",
      status: "已发布",
      companyIntroData: {
        basicInfo: { CEO: "顾嘉唯", 公司名称: "上海灵宇宙科技发展有限公司", 所属行业: "具身智能 / 机器人" },
        foundingTeam: {
          content: "顾嘉唯，创始人兼CEO。本科毕业于同济大学，后被保送清华大学读研。2010年毕业后进入微软亚洲研究院，2014年加入百度深度学习研究院担任人机交互负责人，曾主导研发BaiduEye、DuBike等产品。2016年创办物灵科技，打造了绘本阅读机器人Luka卢卡，全球累计销量近千万台。2023年创办灵宇宙。"
        }
      },
      sections: {}
    }]
  };

  service.upsertCeoPersonsForCompany(state, state.entries.find((entry) => entry.type === "公司" && entry.title === "灵宇宙"));

  const person = state.entries.find((entry) => entry.type === "人物" && entry.title === "顾嘉唯");
  assert(person);
  assert.match(person.personProfile.profileText, /微软亚洲研究院/);
  assert.doesNotMatch(person.sections.教育经历, /同济大学 · 本科/);
  assert.doesNotMatch(person.sections.教育经历, /清华大学 · 硕士/);
  assert.doesNotMatch(person.sections.教育经历, /后被保送清华大学/);
  assert.doesNotMatch(person.sections.工作经历, /微软亚洲研究院 · 研究员 · 2010/);
  assert.doesNotMatch(person.sections.工作经历, /百度深度学习研究院 · 人机交互负责人 · 2014/);
  assert.doesNotMatch(person.sections.工作经历, /物灵科技 · 创始人 · 2016/);
  assert.match(person.sections.工作经历, /灵宇宙 · 创始人兼 CEO · 当前任职/);
});

test("person CEO ingest ignores missing-info placeholders", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "company_1",
      type: "公司",
      title: "深度机智",
      status: "已发布",
      companyIntroData: {
        basicInfo: {
          CEO: "当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。"
        }
      },
      sections: {}
    }]
  };

  const result = service.upsertCeoPersonsForCompany(state, state.entries[0]);

  assert.equal(result.changed, false);
  assert.equal(state.entries.some((entry) => entry.type === "人物"), false);
});
