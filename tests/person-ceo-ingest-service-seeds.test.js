const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonCeoIngestService } = require("../person/ceo/person-ceo-ingest-service.js");
const seeds = require("../person/ceo/person-ceo-seeds.js");

test("person CEO ingest service delegates seed extraction to split seed module", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_")}`
  });
  const company = {
    id: "company_seed_delegate",
    type: "公司",
    title: "赛那德",
    status: "已发布",
    companyIntroData: {
      basicInfo: { CEO: "李华", 公司名称: "赛那德科技有限公司" },
      foundingTeam: { content: "李华是赛那德的创始人兼CEO。王义山担任CTO，负责技术架构。" }
    },
    sections: {}
  };

  assert.deepEqual(service.extractCeoNames(company), seeds.extractCeoNames(company));
  assert.deepEqual(service.extractTeamPersonSeeds(company), seeds.extractTeamPersonSeeds(company));
  assert.deepEqual(service.buildPersonSeedsForCompany(company), seeds.buildPersonSeedsForCompany(company));
  assert.deepEqual(service.buildCompanyNameOptions(company), seeds.buildCompanyNameOptions(company));
});

test("person CEO ingest creates seed persons from core team roles", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_")}`
  });
  const state = {
    entries: [{
      id: "company_1",
      type: "公司",
      title: "赛那德",
      status: "已发布",
      companyIntroData: {
        basicInfo: { CEO: "李华", 公司名称: "赛那德科技有限公司" },
        foundingTeam: { content: "李华是赛那德的创始人兼CEO。王义山担任CTO，负责技术架构。赵敏为董事长。" }
      },
      sections: {
        核心团队: "核心团队包括 CTO 王义山、董事长赵敏。"
      }
    }]
  };

  const result = service.upsertCeoPersonsForCompany(state, state.entries[0], { includeTeam: true });

  assert.equal(result.changed, true);
  const people = state.entries.filter((entry) => entry.type === "人物").sort((a, b) => a.title.localeCompare(b.title, "zh-Hans-CN"));
  assert.deepEqual(people.map((person) => person.title), ["李华", "王义山", "赵敏"]);
  const cto = people.find((person) => person.title === "王义山");
  const chairman = people.find((person) => person.title === "赵敏");
  assert.equal(cto.personProfile.currentTitle, "CTO");
  assert.match(cto.sections.工作经历, /赛那德 · CTO · 当前任职/);
  assert.equal(chairman.personProfile.currentTitle, "董事长");
  assert.match(chairman.sections.工作经历, /赛那德 · 董事长 · 当前任职/);
});

test("person CEO ingest ignores generic board table rows without core roles", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const state = {
    entries: [{
      id: "company_1",
      type: "公司",
      title: "星尘智能",
      status: "已发布",
      companyIntroData: {
        basicInfo: { CEO: "来杰", 公司名称: "星尘智能" },
        foundingTeam: { content: "核心成员 | 序号 | 项目成员 | 职位 | | 1 | 万浩基 | 董事 | | 2 | 吴建平 | 董事 |。创始人兼CEO来杰在机器人领域拥有多年经验。" }
      },
      sections: {}
    }]
  };

  service.upsertCeoPersonsForCompany(state, state.entries[0]);

  const people = state.entries.filter((entry) => entry.type === "人物");
  assert.deepEqual(people.map((person) => person.title), ["来杰"]);
});

test("person CEO ingest rejects sentence fragments while extracting team seeds", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_")}`
  });
  const company = {
    id: "company_fragments",
    type: "公司",
    title: "片段测试",
    status: "已发布",
    companyIntroData: {
      basicInfo: { CEO: "" },
      foundingTeam: {
        content: "公司由王坤拥有多年经验的团队组建，兼首席执行官负责战略；CTO 张三负责技术。"
      }
    },
    sections: {}
  };

  const seeds = service.buildPersonSeedsForCompany(company, { includeTeam: true });

  assert.deepEqual(seeds.map((seed) => `${seed.name}:${seed.role}`), ["张三:CTO"]);
});

test("person CEO ingest rejects Chinese name boundary spillover", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_")}`
  });
  const company = {
    id: "company_boundary",
    type: "公司",
    title: "边界测试",
    status: "已发布",
    companyIntroData: {
      basicInfo: { CEO: "" },
      foundingTeam: {
        content: [
          "CEO李伟和CTO张文君带领的核心团队拥有多年行业积累。",
          "创始团队包括联合创始人兼CEO程国锋博士和联合创始人兼CSO杨成勇博士。",
          "由中兴集团创始人侯为贵发起。"
        ].join("；")
      }
    },
    sections: {}
  };

  const seeds = service.buildPersonSeedsForCompany(company, { includeTeam: true });

  assert.deepEqual(seeds.map((seed) => `${seed.name}:${seed.role}`), [
    "李伟:CEO",
    "张文君:CTO",
    "程国锋:联合创始人兼 CEO",
    "杨成勇:CSO"
  ]);
});

test("person CEO ingest does not turn subsidiary executives into parent-company roles by default", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_")}`
  });
  const company = {
    id: "company_ant_international",
    type: "公司",
    title: "蚂蚁国际",
    status: "已发布",
    companyIntroData: {
      basicInfo: { CEO: "彭杨", 公司名称: "蚂蚁国际" },
      foundingTeam: {
        content: "蚂蚁国际董事长为井贤栋，首席执行官为彭杨。核心团队成员包括：Antom首席执行官Gary Liu、万里汇首席执行官Clara Shi、Bettr首席执行官Huaisheng Chen、ANEXT Bank首席执行官Kai Qiu。"
      }
    },
    sections: {}
  };
  const state = { entries: [company] };

  const result = service.upsertCeoPersonsForCompany(state, company);

  assert.equal(result.changed, true);
  assert.deepEqual(result.persons.map((person) => person.title), ["彭杨"]);
  assert.deepEqual(result.persons[0].personProfile.currentCompanies, ["蚂蚁国际"]);
});

test("person CEO ingest rejects noisy CEO name fragments", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  assert.deepEqual(service.extractCeoNames({
    companyIntroData: { basicInfo: { CEO: "信息" } },
    sections: {}
  }), []);
  assert.deepEqual(service.extractCeoNames({
    companyIntroData: { basicInfo: { CEO: "人高晓飞" } },
    sections: {}
  }), []);
  assert.deepEqual(service.extractCeoNames({
    companyIntroData: { basicInfo: { CEO: "当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。" } },
    sections: {}
  }), []);
  assert.deepEqual(service.extractCeoNames({
    companyIntroData: { basicInfo: { CEO: "James Graham. Dr Alan" } },
    sections: {}
  }), []);
  assert.deepEqual(service.buildPersonSeedsForCompany({
    type: "公司",
    title: "Recce",
    companyIntroData: { basicInfo: { CEO: "James Graham. Dr Alan", 公司名称: "Recce" } },
    sections: {}
  }, { ceoNames: ["James Graham. Dr Alan"] }), []);
});

test("person CEO ingest keeps valid Chinese and English CEO names", () => {
  const service = createPersonCeoIngestService({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });

  assert.deepEqual(service.extractCeoNames({
    companyIntroData: { basicInfo: { CEO: "高晓飞" } },
    sections: {}
  }), ["高晓飞"]);
  assert.deepEqual(service.extractCeoNames({
    companyIntroData: { basicInfo: { CEO: "Oren Kaniel" } },
    sections: {}
  }), ["Oren Kaniel"]);
});

test("an explicit empty CEO decision cannot fall back to names in company text", () => {
  const company = { id: "company", type: "公司", title: "示例公司", sections: { CEO: "张三" } };
  const service = createPersonCeoIngestService();
  const state = { entries: [company] };
  assert.equal(seeds.buildPersonSeedsForCompany(company).length, 1);
  assert.deepEqual(service.upsertCeoPersonsForCompany(state, company, { ceoNames: [], includeTeam: false }), { changed: false, persons: [] });
  assert.deepEqual(state.entries, [company]);
  assert.throws(() => seeds.buildPersonSeedsForCompany(company, { ceoNames: null }), /must be an array/);
});
