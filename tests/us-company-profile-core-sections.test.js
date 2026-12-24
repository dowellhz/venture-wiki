const assert = require("node:assert/strict");
const test = require("node:test");

const {
  US_COMPANY_CORE_DETAIL_SECTIONS,
  buildUsCompanySections,
  resolveUsCompanyInvestmentField
} = require("../us-company/profile-core-sections.js");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

test("US company core profile sections stay stable", () => {
  assert.deepEqual(US_COMPANY_CORE_DETAIL_SECTIONS, [
    "公司简介",
    "公司定位",
    "投资领域",
    "CEO",
    "创始团队",
    "核心业务",
    "产品与服务",
    "经营进展",
    "商业模式",
    "本轮融资",
    "融资历史",
    "财务与经营数据",
    "风险与问题",
    "观点",
    "竞争格局与差异化",
    "技术与产品壁垒"
  ]);
});

test("US company section builder preserves positioning, funding, and risk sections", () => {
  const sections = buildUsCompanySections({
    oneLinerZh: "Tripo AI 是一家提供 AI 3D 内容生成平台的公司。",
    fundingDate: "2026-07-02T00:00:00.000Z",
    fundingRound: "Series A",
    fundingAmount: "150 million USD",
    investors: "global funds and Korea brokers",
    risks: "当前仅有融资新闻来源，产品商业化数据仍需补充核验。"
  });

  assert.equal(sections["公司定位"], "Tripo AI 是一家提供 AI 3D 内容生成平台的公司。");
  assert.equal(sections["本轮融资"], "时间：2026-07-02；轮次：A轮；金额：150 million USD；投资方：global funds and Korea brokers");
  assert.equal(sections["融资历史"], sections["本轮融资"]);
  assert.equal(sections["风险与问题"], "当前仅有融资新闻来源，产品商业化数据仍需补充核验。");
});

test("US company section builder preserves unresolved verification issues", () => {
  const sections = buildUsCompanySections({
    verificationIssues: [
      "官网主体与融资新闻名称尚未完全对齐。",
      "官网主体与融资新闻名称尚未完全对齐。"
    ]
  });

  assert.equal(sections["US雷达核验问题"], "1. 官网主体与融资新闻名称尚未完全对齐。");
});

test("US company section builder keeps empty core sections and removes non-core placeholders", () => {
  const sections = buildUsCompanySections({
    sections: {
      "财务与经营数据": "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      "行业地位": "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    }
  });

  assert.equal(Object.prototype.hasOwnProperty.call(sections, "财务与经营数据"), true);
  assert.equal(sections["财务与经营数据"], "当前来源未找到相关可确认信息，需补充材料或人工核验。");
  assert.equal(Object.prototype.hasOwnProperty.call(sections, "行业地位"), false);
  assert.deepEqual(US_COMPANY_CORE_DETAIL_SECTIONS.filter((name) => !(name in sections)), []);
});

test("US company section builder clears copied products and preserves independent product content", () => {
  const copied = buildUsCompanySections({
    sections: {
      核心业务: "提供企业 AI 工作流。",
      产品与服务: "  提供企业 AI 工作流。  "
    }
  });
  const independent = buildUsCompanySections({
    sections: {
      核心业务: "提供企业 AI 工作流。",
      产品与服务: "产品包括流程编排平台和审计控制台。"
    }
  });

  assert.equal(copied["核心业务"], "提供企业 AI 工作流。");
  assert.equal(copied["产品与服务"], "");
  assert.equal(independent["产品与服务"], "产品包括流程编排平台和审计控制台。");
});

test("US company section builder projects canonical directory classification into investment field", () => {
  const company = withClassification({
    sections: { 投资领域: "企业软件与云计算" }
  }, "AI 与智能化", "AI Infra");

  assert.equal(resolveUsCompanyInvestmentField(company), "AI 与智能化 / AI Infra");
  assert.equal(buildUsCompanySections(company)["投资领域"], "AI 与智能化 / AI Infra");
});

test("US company investment field ignores free text when classification is unavailable", () => {
  const company = { companyIntroData: { basicInfo: { 所属行业: "企业软件" } } };

  assert.equal(resolveUsCompanyInvestmentField(company), "");
});

function withClassification(company, level1, level2) {
  return {
    ...company,
    directoryCategoryClassification: normalizeCompanyDirectoryClassification({
      method: "manual",
      categories: [{ level1, level2, confidence: 1 }]
    }, company, investmentFieldTaxonomy, { refreshSignatures: true })
  };
}
