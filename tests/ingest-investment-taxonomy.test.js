const assert = require("node:assert/strict");
const test = require("node:test");

const {
  getCompanyTaxonomyFromState,
  inferInvestmentField,
  normalizeCompanyTaxonomy
} = require("../company/ingest/ingest-investment-taxonomy.js");

test("company ingest taxonomy normalizes configured categories", () => {
  assert.deepEqual(normalizeCompanyTaxonomy([
    { level1: " 企业服务 ", level2: [" 数据基础设施 ", "", null] },
    { level1: "", level2: ["芯片设计"] },
    { level1: "半导体", level2: "芯片设计" }
  ]), [
    { level1: "企业服务", level2: ["数据基础设施"] }
  ]);
});

test("company ingest taxonomy uses configured state before fallback", () => {
  const fallback = [{ level1: "默认", level2: ["默认二级"] }];
  const configured = [{ level1: "AI", level2: ["AI Infra"] }];

  assert.deepEqual(getCompanyTaxonomyFromState({ companyTaxonomy: configured }, fallback), configured);
  assert.deepEqual(getCompanyTaxonomyFromState({ companyTaxonomy: [] }, fallback), fallback);
});

test("company ingest taxonomy infers field only from business context", () => {
  const taxonomy = [{ level1: "企业服务", level2: ["IT 运维"] }];
  const intakeRules = { noEvidenceText: "无可确认信息" };

  assert.equal(inferInvestmentField("目录：IT 运维、AI Infra、大模型", taxonomy, intakeRules), "无可确认信息");
  assert.equal(
    inferInvestmentField("星辰天合专注于软件定义存储产品，为企业客户提供数据基础设施。", taxonomy, intakeRules),
    "一级类目：企业服务；二级类目：IT 运维"
  );
});
