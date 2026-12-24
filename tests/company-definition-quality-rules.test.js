const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inspectCompanyQuality,
  isCompanyDefinitionText
} = require("../company/quality/company-quality-audit-service.js");

test("company definition text accepts business plus operation status but rejects IPO headlines", () => {
  assert.equal(isCompanyDefinitionText("Momenta是一家自动驾驶与物理AI技术公司，面向车企提供量产辅助驾驶方案，并推进港股IPO。"), true);
  assert.equal(isCompanyDefinitionText("Natural是一家AI Agent支付基础设施研发商，定位为AI Agent的代理编排层，让AI Agent能够自主持有资金、收款、付款和转账。"), true);
  assert.equal(isCompanyDefinitionText("消息称Momenta已秘密递交香港IPO申请，或融资10亿美元。"), false);
});

test("company quality audit accepts Natural's structured company definition", () => {
  const summary = "Natural是一家AI Agent支付基础设施研发商，定位为AI Agent的代理编排层，让AI Agent能够自主持有资金、收款、付款和转账。";
  const result = inspectCompanyQuality({
    title: "Natural",
    type: "公司",
    summary,
    companyIntroData: {
      basicInfo: { 公司名称: "Natural" },
      oneLine: { content: summary }
    },
    sections: {}
  }, { profile: "financing_radar" });

  const definitionCategories = new Set([
    "company_summary_not_definition",
    "company_one_line_not_definition",
    "radar_company_summary_not_definition"
  ]);
  assert.equal(result.findings.some((finding) => definitionCategories.has(finding.category)), false);
});

test("company quality audit accepts research laboratory definitions without misreading service recipients", () => {
  const summary = "Mirendil是一家前沿AI研究实验室，致力于构建自主的AI系统以加速AI研究与开发，旨在将前沿AI能力民主化，已获2亿美元种子轮融资。";
  const oneLine = "Mirendil是由前Anthropic研究员Behnam Neyshabur等人创立的AI研究实验室，专注于构建能够自主进行AI研究的系统，为其他实验室和科学领域提供研究自动化平台。";
  const result = inspectCompanyQuality({
    title: "Mirendil",
    type: "公司",
    summary,
    companyIntroData: {
      basicInfo: { 公司名称: "Mirendil" },
      oneLine: { content: oneLine }
    },
    sections: {}
  });

  assert.equal(isCompanyDefinitionText(summary), true);
  assert.equal(result.findings.some((finding) => finding.category === "company_summary_not_definition"), false);
  assert.equal(result.findings.some((finding) => finding.category === "company_one_line_not_definition"), false);
});

test("company quality audit keeps the leading company subject ahead of recipient phrases", () => {
  const summary = "芯网动力是一家智算互联核心解决方案提供商，主营集成电路设计与销售，面向AI算力网络场景提供全栈产品与服务。";
  const oneLine = "深圳芯网动力科技有限公司（简称“芯网动力”）是一家智算互联核心解决方案提供商，为客户提供一站式技术解决方案。";
  const result = inspectCompanyQuality({
    title: "芯网动力",
    type: "公司",
    summary,
    companyIntroData: {
      basicInfo: { 公司名称: "深圳芯网动力科技有限公司" },
      oneLine: { content: oneLine }
    },
    sections: {}
  });

  assert.equal(result.findings.some((finding) => finding.category === "company_summary_not_definition"), false);
  assert.equal(result.findings.some((finding) => finding.category === "company_one_line_not_definition"), false);
});
