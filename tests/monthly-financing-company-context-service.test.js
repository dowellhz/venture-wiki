"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createMonthlyFinancingCompanyContextService
} = require("../financing-trends/monthly-financing-company-context-service.js");
const {
  formatMonthlyFinancingCompanyContext
} = require("../financing-trends/monthly-financing-company-context-formatter.js");

test("monthly company context prioritizes exactly linked ingested profiles across report cohorts", async () => {
  const events = [
    event("e_top", "cn_top", "星火智能", "CN"),
    event("e_early", "us_early", "Aero Agent", "OVERSEAS"),
    event("e_external", "", "Search Only AI", "OVERSEAS")
  ];
  const service = createMonthlyFinancingCompanyContextService({
    readUsCompanySourcesByCompanyIds: async (ids) => {
      assert.deepEqual(ids, ["us_early"]);
      return [{ companyId: "us_early", title: "Aero product", url: "https://aero.test/product" }];
    }
  });
  const context = await service.buildCompanyContext({
    digest: {
      allEvents: events,
      topAmountEvents: [events[0], events[2]],
      earlyStageEvents: [events[1]],
      recentEvents: events
    },
    entries: [{
      id: "cn_top",
      title: "星火智能",
      summary: "企业级 AI 推理平台。",
      sections: {
        商业模式: "按调用量收费。",
        客户与案例: "服务制造业客户。",
        风险与问题: "客户集中度较高。"
      },
      sourceIds: ["cn_source"]
    }],
    usCompanies: [{
      id: "us_early",
      title: "Aero Agent",
      sections: { 产品与服务: "提供航空维修 Agent。" },
      companyIntroData: { progress: { overall: "已进入三家航空公司试点。" } }
    }],
    sources: [{ id: "cn_source", title: "公司官网", url: "https://spark.test/about" }]
  });

  assert.equal(context.policy, "ingested_company_first");
  assert.equal(context.eventCount, 3);
  assert.equal(context.linkedEventCount, 2);
  assert.equal(context.linkedCompanyCount, 2);
  assert.equal(context.includedCompanyCount, 2);
  assert.deepEqual(context.companies.map((company) => company.companyId), ["cn_top", "us_early"]);
  assert.equal(context.companies[0].fields.businessModel.content, "按调用量收费。");
  assert.equal(context.companies[1].fields.operatingProgress.content, "overall：已进入三家航空公司试点。");
  assert.equal(context.companies[1].sources[0].url, "https://aero.test/product");
  assert.equal(context.companies.some((company) => company.companyName === "Search Only AI"), false);
});

test("monthly company context is bounded and retains source-read failures as visible warnings", async () => {
  const events = Array.from({ length: 5 }, (_, index) => event(`e_${index}`, `us_${index}`, `AI ${index}`, "OVERSEAS"));
  const service = createMonthlyFinancingCompanyContextService({
    readUsCompanySourcesByCompanyIds: async () => { throw new Error("database unavailable"); },
    limits: { maxCompanies: 2, maxFieldChars: 20, maxCompanyChars: 700, maxTotalChars: 1200 }
  });
  const context = await service.buildCompanyContext({
    digest: { allEvents: events, topAmountEvents: events, earlyStageEvents: events, recentEvents: events },
    usCompanies: events.map((item, index) => ({
      id: item.entryId,
      title: item.companyName,
      sections: { 核心业务: `第${index}家公司提供企业人工智能软件和自动化服务。`.repeat(5) }
    }))
  });

  assert.equal(context.selectedCompanyCount, 2);
  assert.equal(context.companies.length <= 2, true);
  assert.equal(context.companies[0].fields.coreBusiness.content.length <= 20, true);
  assert.match(context.warnings.join(" "), /海外公司来源读取失败/);
});

test("monthly company context withholds cross-library same-name collisions without merging entities", async () => {
  const overseas = event("e_us", "us_same", "Mirendil", "OVERSEAS");
  const local = event("e_cn", "cn_same", "Mirendil", "CN");
  const service = createMonthlyFinancingCompanyContextService();
  const context = await service.buildCompanyContext({
    digest: {
      allEvents: [overseas, local],
      topAmountEvents: [overseas],
      earlyStageEvents: [local],
      recentEvents: []
    },
    entries: [{ id: "cn_same", title: "Mirendil", sections: { 核心业务: "中国档案内容。" } }],
    usCompanies: [{ id: "us_same", title: "Mirendil", sections: { 核心业务: "海外档案内容。" } }]
  });

  assert.equal(context.companies.length, 1);
  assert.equal(context.companies[0].companyId, "us_same");
  assert.match(context.warnings.join(" "), /未自动合并实体/);
});

test("monthly company context formatter makes internal profiles primary and external companies supplemental", () => {
  const text = formatMonthlyFinancingCompanyContext({
    policy: "ingested_company_first",
    eventCount: 10,
    linkedEventCount: 6,
    includedCompanyCount: 3,
    companies: [{
      companyId: "entry_1",
      companyName: "星火智能",
      region: "CN",
      profileType: "wiki_entry",
      selectionReasons: ["top_amount"],
      financingEvent: { date: "2026-07-10", round: "A轮", amount: "1亿元", investors: ["示例资本"] },
      fields: { businessModel: { label: "商业模式", content: "订阅收费。" } },
      sources: [{ title: "官网", url: "https://spark.test" }]
    }]
  });

  assert.match(text, /已入库公司优先/);
  assert.match(text, /外部搜索可以补充新公司或行业背景/);
  assert.match(text, /至少三分之二来自这些公司/);
  assert.match(text, /不得使用“资料包公司”/);
  assert.match(text, /不能加入本期融资统计/);
  assert.match(text, /商业模式：订阅收费/);
});

function event(id, entryId, companyName, region) {
  return {
    id,
    entryId,
    companyName,
    region,
    financingDate: "2026-07-10",
    financingRound: "种子轮",
    financingAmount: "1000万元",
    investors: ["示例资本"],
    sourceUrls: [`https://example.com/${id}`]
  };
}
