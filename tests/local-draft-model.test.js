const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/local-draft-model.js");

test("local draft model infers type title summary and sections", () => {
  const model = create({
    templates: { 公司: ["简介", "投资领域"], 行业: ["概览"] },
    getCompanyTaxonomy: () => [{ level1: "AI", level2: ["AI 应用"] }],
    getDraftCount: () => 2
  });

  assert.equal(model.inferType("公司融资收入产品"), "公司");
  assert.equal(model.inferTitle("蓝海智能公司专注 AI 应用", "fallback.txt", "公司"), "蓝海智能");
  assert.equal(model.inferTitle("", "", "行业"), "行业资料 3");
  assert.equal(model.summarize("a".repeat(130)), `${"a".repeat(126)}...`);
  assert.deepEqual(model.buildSections("公司", "公司主营 AI 应用产品"), {
    简介: "公司主营 AI 应用产品",
    投资领域: "一级类目：AI；二级类目：AI 应用"
  });
});

test("local draft model ignores taxonomy list pasted as source text", () => {
  const taxonomy = [
    { level1: "AI", level2: ["大模型", "AI 应用", "AI Infra", "AI Agent"] },
    { level1: "半导体", level2: ["芯片设计", "AI 芯片", "EDA", "半导体设备"] },
    { level1: "工业", level2: ["工业软件", "智能制造", "工业自动化", "仓储自动化"] },
    { level1: "医疗", level2: ["医疗器械", "创新药", "AI 医疗", "数字疗法"] }
  ];
  const model = create({ templates: {}, getCompanyTaxonomy: () => taxonomy });
  const taxonomyDump = taxonomy.map((item) => `${item.level1} ${item.level2.join(" ")}`).join("\n");

  assert.equal(model.looksLikeInvestmentTaxonomyListing(taxonomyDump, taxonomy), true);
  assert.equal(model.inferInvestmentField(taxonomyDump), "当前来源未找到相关可确认信息，需补充材料或人工核验。");
});
