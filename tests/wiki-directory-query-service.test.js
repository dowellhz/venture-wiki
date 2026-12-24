const assert = require("node:assert/strict");
const test = require("node:test");
const { createWikiDirectoryQueryService } = require("../entry/wiki-directory-query-service.js");

test("wiki directory query service builds summary and paged company entries", () => {
  const service = createWikiDirectoryQueryService();
  const state = {
    companyTaxonomy: [{ level1: "AI", level2: ["模型", "基础设施"] }],
    entries: [
      {
        id: "company_1",
        title: "模型公司",
        type: "公司",
        summary: "AI 模型公司",
        companyAliases: ["ModelCo"],
        sections: { 投资领域: "一级类目：AI\n二级类目：模型" },
        updatedAt: "2026-01-03T00:00:00.000Z"
      },
      {
        id: "company_2",
        title: "基础设施公司",
        type: "公司",
        sections: { 投资领域: "一级类目：AI\n二级类目：基础设施", 公司阶段: "B轮" },
        updatedAt: "2026-01-02T00:00:00.000Z"
      },
      {
        id: "company_3",
        title: "其他公司",
        type: "公司",
        sections: {},
        updatedAt: "2026-01-01T00:00:00.000Z"
      },
      {
        id: "person_1",
        title: "张三",
        type: "人物",
        personProfile: { industryCategories: [{ level1: "AI", level2: "模型" }] }
      }
    ]
  };

  const summary = service.buildSummary(state);
  assert.equal(summary.counts.公司, 3);
  assert.equal(summary.counts.人物, 1);
  assert.deepEqual(summary.companyTaxonomy[0], {
    level1: "AI",
    count: 2,
    level2: [{ name: "模型", count: 1 }, { name: "基础设施", count: 1 }]
  });
  assert.deepEqual(summary.personTaxonomy[0], {
    level1: "AI",
    count: 1,
    level2: [{ name: "模型", count: 1 }]
  });

  const page = service.queryEntries(state, { type: "公司", level1: "AI", page: 1, pageSize: 1 });
  assert.equal(page.total, 2);
  assert.equal(page.totalPages, 2);
  assert.equal(page.entries.length, 1);
  assert.equal(page.entries[0].id, "company_1");
  assert.equal(page.entries[0].categoryText, "AI / 模型");
  assert.equal(page.entries[0].investmentFieldText, "一级类目：AI 二级类目：模型");
  assert.deepEqual(page.entries[0].aliases, ["ModelCo"]);
  assert.deepEqual(page.filterOptions, {
    stages: ["B轮", "未明确"],
    categories: ["AI"]
  });

  const filtered = service.queryEntries(state, {
    type: "公司",
    stageFilters: ["B轮"],
    categoryFilters: ["AI"],
    page: 1,
    pageSize: 10
  });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.entries[0].id, "company_2");
  assert.deepEqual(filtered.route.stageFilters, ["B轮"]);
  assert.deepEqual(filtered.route.categoryFilters, ["AI"]);
});

test("wiki directory query service derives company stage from the latest dated financing round", () => {
  const service = createWikiDirectoryQueryService();
  const state = {
    entries: [
      {
        id: "company_draig",
        title: "Draig",
        type: "公司",
        companyIntroData: {
          basicInfo: { 公司阶段: "临床阶段" },
          financing: {
            rounds: [
              { date: "2025年6月", round: "A轮" },
              { date: "2026年7月", round: "B轮" },
              { date: "2024年", round: "种子轮" }
            ]
          }
        },
        updatedAt: "2026-07-16T00:00:00.000Z"
      },
      {
        id: "company_invalid_stage",
        title: "无明确轮次公司",
        type: "公司",
        companyIntroData: {
          basicInfo: { 公司阶段: "商业化阶段" },
          financing: { rounds: [{ date: "2026年7月", round: "新一轮融资" }] }
        },
        updatedAt: "2026-07-15T00:00:00.000Z"
      }
    ]
  };

  const page = service.queryEntries(state, { type: "公司", page: 1, pageSize: 10 });
  assert.equal(page.entries[0].stage, "B轮");
  assert.equal(page.entries[1].stage, "");
  assert.deepEqual(page.filterOptions.stages, ["B轮", "未明确"]);
});

test("wiki directory query service uses fallback taxonomy for level1 pages", () => {
  const service = createWikiDirectoryQueryService({
    investmentFieldTaxonomy: [{ level1: "AI 与智能化", level2: ["大模型", "AI 应用", "AI Infra"] }]
  });
  const state = {
    companyTaxonomy: [],
    entries: [
      {
        id: "company_ai",
        title: "AI 基础设施公司",
        type: "公司",
        sections: { 投资领域: "AI Infra" },
        updatedAt: "2026-01-03T00:00:00.000Z"
      },
      {
        id: "company_other",
        title: "其他公司",
        type: "公司",
        sections: { 投资领域: "工业机器人" },
        updatedAt: "2026-01-02T00:00:00.000Z"
      }
    ]
  };

  const summary = service.buildSummary(state);
  assert.equal(summary.companyTaxonomy.find((item) => item.level1 === "AI 与智能化")?.count, 1);

  const page = service.queryEntries(state, { type: "公司", level1: "AI 与智能化", page: 1, pageSize: 10 });
  assert.equal(page.total, 1);
  assert.equal(page.entries[0].id, "company_ai");
  assert.equal(page.entries[0].categoryText, "AI 与智能化 / AI Infra");
});

test("wiki directory query service infers medical category from business aliases", () => {
  const service = createWikiDirectoryQueryService({
    investmentFieldTaxonomy: [{ level1: "医疗健康", level2: ["创新药", "医疗器械", "AI 医疗"] }]
  });
  const state = {
    companyTaxonomy: [],
    entries: [{
      id: "company_bio",
      title: "Flare Therapeutics",
      type: "公司",
      summary: "Flare Therapeutics是一家临床阶段生物技术公司，专注于靶向转录因子开发精准肿瘤药物。",
      sections: {},
      updatedAt: "2026-01-03T00:00:00.000Z"
    }]
  };

  const summary = service.buildSummary(state);
  assert.equal(summary.companyTaxonomy.find((item) => item.level1 === "医疗健康")?.count, 1);

  const page = service.queryEntries(state, { type: "公司", level1: "医疗健康", page: 1, pageSize: 10 });
  assert.equal(page.total, 1);
  assert.equal(page.entries[0].categoryText, "医疗健康 / 创新药");
});

test("wiki directory query service avoids embedded short English alias matches", () => {
  const service = createWikiDirectoryQueryService({
    investmentFieldTaxonomy: [{ level1: "医疗健康", level2: ["医药研发工具"] }]
  });
  const state = {
    companyTaxonomy: [],
    entries: [{
      id: "company_micro_led",
      title: "光擎源",
      type: "公司",
      summary: "光擎源是一家芯片间数据传输服务商，基于Micro-LED光互连平台提供高密度光互连解决方案。",
      sections: {},
      updatedAt: "2026-01-03T00:00:00.000Z"
    }]
  };

  const page = service.queryEntries(state, { type: "公司", level1: "医疗健康", page: 1, pageSize: 10 });
  assert.equal(page.total, 0);
});

test("wiki directory query service prefers precomputed company categories", () => {
  const service = createWikiDirectoryQueryService({
    investmentFieldTaxonomy: [{ level1: "AI 与智能化", level2: ["AI Agent"] }]
  });
  const state = {
    companyTaxonomy: [],
    entries: [{
      id: "company_precomputed",
      title: "已预计算公司",
      type: "公司",
      summary: "这是一家AI代理平台公司。",
      sections: {},
      directoryCategories: [{ level1: "医疗健康", level2: "创新药" }],
      updatedAt: "2026-01-03T00:00:00.000Z"
    }]
  };

  const medical = service.queryEntries(state, { type: "公司", level1: "医疗健康", page: 1, pageSize: 10 });
  const ai = service.queryEntries(state, { type: "公司", level1: "AI 与智能化", page: 1, pageSize: 10 });
  assert.equal(medical.total, 1);
  assert.equal(medical.entries[0].categoryText, "医疗健康 / 创新药");
  assert.equal(ai.total, 0);
});

test("wiki directory query service sorts core directory entries by stable ingest time", () => {
  const service = createWikiDirectoryQueryService();
  for (const type of ["公司", "人物", "行业", "速递"]) {
    const state = {
      entries: [
        {
          id: `${type}_old_repaired`,
          title: `旧${type}`,
          type,
          summary: "旧条目被近期修复过。",
          ingestedAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-07-01T00:00:00.000Z"
        },
        {
          id: `${type}_new`,
          title: `新${type}`,
          type,
          summary: "新入库条目。",
          ingestedAt: "2026-06-01T00:00:00.000Z",
          updatedAt: "2026-06-01T00:00:00.000Z"
        }
      ]
    };

    const page = service.queryEntries(state, { type, page: 1, pageSize: 10 });

    assert.deepEqual(page.entries.map((entry) => entry.id), [`${type}_new`, `${type}_old_repaired`], type);
  }
});

test("wiki directory query service filters industry entries by canonical content type", () => {
  const service = createWikiDirectoryQueryService();
  const state = {
    entries: [
      { id: "paper", title: "论文 A", type: "行业", researchPlan: { template: "paper_analysis" } },
      { id: "report", title: "行业报告 B", type: "行业", researchTemplate: "industry_overview" }
    ]
  };

  const page = service.queryEntries(state, {
    type: "行业",
    contentType: "paper_analysis",
    page: 1,
    pageSize: 10
  });

  assert.deepEqual(page.entries.map((entry) => entry.id), ["paper"]);
  assert.equal(page.entries[0].contentType, "paper_analysis");
  assert.deepEqual(page.contentTypeCounts, { paper_analysis: 1, prospectus_analysis: 0, research_report: 1 });
  assert.equal(page.route.contentType, "paper_analysis");
});

test("wiki directory query service does not infer graph relations from entry text", () => {
  const service = createWikiDirectoryQueryService();
  const page = service.queryEntries({
    entries: [{
      id: "report_1",
      title: "世界模型行业研究",
      type: "行业",
      summary: "Latent World Action Model"
    }]
  }, {
    type: "行业",
    graphNodeType: "technology",
    graphKey: "latent world action model"
  });

  assert.equal(page.total, 0);
  assert.equal(page.route.graphNodeType, "technology");
});
