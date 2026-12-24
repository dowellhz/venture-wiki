const assert = require("node:assert/strict");
const test = require("node:test");

global.window = global;
require("../frontend/company-directory-model.js");
require("../person/model/person-fact-model.js");
require("../frontend/person-directory-model.js");

function createModel() {
  return window.WikiPersonDirectoryModel.create({
    companyDirectoryModel: window.WikiCompanyDirectoryModel.create({}),
    personFactModel: window.WikiPersonFactModel.create({
      now: () => "2026-01-01T00:00:00.000Z",
      id: (prefix) => `${prefix}_test`
    })
  });
}

test("person directory extracts real names from long company CEO text", () => {
  const model = createModel();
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

  const people = model.getPersonEntries({ state });

  assert.equal(people.length, 1);
  assert.equal(people[0].title, "孙天祥");
  assert.equal(people[0].status, "seeded");
  assert.equal(people[0].companyIntro, "");
  assert.match(people[0].personProfile.profileText, /孙天祥现任Analemma CEO/);
});

test("person directory hides invalid person names from stored and seeded entries", () => {
  const model = createModel();
  const state = {
    entries: [
      {
        id: "person_bad",
        type: "人物",
        title: "需补充材料或人工核验。",
        status: "已发布",
        personProfile: { dataStatus: "enriched" },
        summary: "需补充材料或人工核验。现任茵诺医药 CEO。"
      },
      {
        id: "company_bad",
        type: "公司",
        title: "深度机智",
        status: "已发布",
        companyIntroData: {
          basicInfo: {
            CEO: "当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。"
          }
        },
        sections: {}
      },
      {
        id: "company_good",
        type: "公司",
        title: "蓝海智能",
        status: "已发布",
        companyIntroData: { basicInfo: { CEO: "张三" } },
        sections: {}
      }
    ]
  };

  const people = model.getPersonEntries({ state });

  assert.deepEqual(people.map((entry) => entry.title), ["张三"]);
});

test("person directory prefers stored people over same-company seeded people", () => {
  const model = createModel();
  const state = {
    entries: [
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        status: "已发布",
        personProfile: {
          dataStatus: "enriched",
          currentCompanies: ["蓝海智能"],
          companyRelations: [{ companyName: "蓝海智能" }]
        },
        sections: { 关联公司: "蓝海智能" },
        summary: "张三现任蓝海智能 CEO。"
      },
      {
        id: "company_1",
        type: "公司",
        title: "蓝海智能",
        status: "已发布",
        companyIntroData: { basicInfo: { CEO: "张三" } },
        sections: {}
      }
    ]
  };

  const people = model.getPersonEntries({ state });

  assert.equal(people.length, 1);
  assert.equal(people[0].id, "person_1");
  assert.equal(people[0].status, "已发布");
});

test("person directory deduplicates stored people when company aliases overlap", () => {
  const model = createModel();
  const state = {
    entries: [
      {
        id: "person_new",
        type: "人物",
        title: "张立华",
        status: "已发布",
        updatedAt: "2026-01-02T00:00:00.000Z",
        personProfile: {
          dataStatus: "enriched",
          currentCompanies: ["飞捷科思"],
          companyRelations: [{ companyName: "飞捷科思", companyNames: ["飞捷科思", "飞捷科思智能科技"] }]
        },
        sections: { 关联公司: "飞捷科思、飞捷科思智能科技" },
        summary: "张立华现任飞捷科思 CEO。"
      },
      {
        id: "person_old",
        type: "人物",
        title: "张立华",
        status: "已发布",
        updatedAt: "2026-01-01T00:00:00.000Z",
        personProfile: {
          dataStatus: "enriched",
          currentCompanies: ["飞捷科思"],
          companyRelations: [{ companyName: "飞捷科思", companyNames: ["飞捷科思", "飞捷科思智能科技（上海）"] }]
        },
        sections: { 关联公司: "飞捷科思、飞捷科思智能科技（上海）" },
        summary: "张立华现任飞捷科思 CEO。"
      }
    ]
  };

  const people = model.getPersonEntries({ state });

  assert.equal(people.length, 1);
  assert.equal(people[0].id, "person_new");
});

test("person directory keeps same-name people when company relation is unknown", () => {
  const model = createModel();
  const state = {
    entries: [
      {
        id: "person_left",
        type: "人物",
        title: "张伟",
        status: "已发布",
        updatedAt: "2026-01-02T00:00:00.000Z",
        personProfile: { dataStatus: "enriched" },
        summary: "张伟为待核验人物。"
      },
      {
        id: "person_right",
        type: "人物",
        title: "张伟",
        status: "已发布",
        updatedAt: "2026-01-01T00:00:00.000Z",
        personProfile: { dataStatus: "enriched" },
        summary: "张伟为另一条待核验人物。"
      }
    ]
  };

  const people = model.getPersonEntries({ state });

  assert.equal(people.length, 2);
});

test("person directory hides CEO seed when stored person already mentions same company", () => {
  const model = createModel();
  const state = {
    companyTaxonomy: [{
      level1: "机器人",
      level2: ["工业机器人"]
    }],
    entries: [
      {
        id: "person_stale",
        type: "人物",
        title: "张玉峰",
        status: "已发布",
        personProfile: { dataStatus: "enriched" },
        summary: "张玉峰现任无界动力 创始人兼 CEO。",
        sections: {}
      },
      {
        id: "company_1",
        type: "公司",
        title: "无界动力",
        status: "已发布",
        updatedAt: "2026-01-02T00:00:00.000Z",
        companyIntroData: { basicInfo: { CEO: "张玉峰" } },
        sections: { 投资领域: "机器人 / 工业机器人" }
      }
    ]
  };

  const people = model.getPersonEntries({ state });

  assert.equal(people.length, 1);
  assert.equal(people[0].title, "张玉峰");
  assert.equal(people[0].id, "person_stale");
  assert.equal(people[0].status, "已发布");
});

test("person directory derives stored person categories from related company", () => {
  const model = createModel();
  const state = {
    companyTaxonomy: [{
      level1: "机器人",
      level2: ["工业机器人"]
    }],
    entries: [
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        status: "已发布",
        personProfile: {
          dataStatus: "enriched",
          currentCompanies: ["无界动力"],
          companyRelations: [{ companyEntryId: "company_1", companyName: "无界动力" }],
          industryCategories: []
        },
        summary: "张三现任无界动力 CEO。",
        sections: { 关联公司: "无界动力" }
      },
      {
        id: "company_1",
        type: "公司",
        title: "无界动力",
        status: "已发布",
        sections: { 投资领域: "机器人 / 工业机器人" }
      }
    ]
  };

  const people = model.getPersonEntries({ state });

  assert.equal(people.length, 1);
  assert.deepEqual(people[0].personProfile.industryCategories, [
    { level1: "机器人", level2: "工业机器人" }
  ]);
  assert.equal(people[0].sections.行业分类, "机器人 / 工业机器人");
  assert.deepEqual(model.getPersonEntries({ state, level1: "机器人", level2: "工业机器人" }).map((entry) => entry.title), ["张三"]);
});
