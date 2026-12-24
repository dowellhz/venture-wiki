const test = require("node:test");
const assert = require("node:assert/strict");
const { extractCompetitorSection, repairCompanySectionIntegrity } = require("../quality/section-integrity-service.js");

test("extractCompetitorSection rebuilds flattened markdown table", () => {
  const text = "8. 市场与行业 月之暗面融资规模位居行业前列。 | 竞争对手 | 竞争领域/特点 | 来源 | | --- | --- | --- | | 智谱AI | 同为AI六小虎 | [S1] | | MiniMax | 同为大模型创业公司 | [S2] | 10. 经营进展 公司持续迭代 Kimi。";

  const result = extractCompetitorSection(text);

  assert.equal(result, [
    "| 竞争对手 | 竞争领域/特点 | 来源 |",
    "| --- | --- | --- |",
    "| 智谱AI | 同为AI六小虎 | [S1] |",
    "| MiniMax | 同为大模型创业公司 | [S2] |"
  ].join("\n"));
});

test("repairCompanySectionIntegrity fills missing competitor section only for company entries", () => {
  const result = repairCompanySectionIntegrity({
    type: "公司",
    sections: {
      行业地位: "融资规模位居行业前列。",
      竞争对手: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    },
    companyIntro: "8. 市场与行业\n| 竞争对手 | 特点 |\n| --- | --- |\n| 智谱AI | 大模型公司 |"
  });

  assert.match(result.竞争对手, /智谱AI/);
});

test("repairCompanySectionIntegrity removes orphan commas before company entries are stored", () => {
  const result = repairCompanySectionIntegrity({
    type: "公司",
    sections: {
      近期动态: "，公司完成新一轮融资。 ，公司随后启动交付。",
      经营进展: "客户数量增长，公司继续扩大产能。"
    }
  });

  assert.equal(result.近期动态, "公司完成新一轮融资。 公司随后启动交付。");
  assert.match(result.经营进展, /增长，公司/);
});

test("repairCompanySectionIntegrity does not treat peer recognition as competitors", () => {
  const result = repairCompanySectionIntegrity({
    type: "公司",
    sections: {
      行业地位: "赫兹生命研发实力得到同行及上下游企业高度认可。",
      竞争对手: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    },
    companyIntro: "8. 市场与行业\n赫兹生命基于新型VLPs平台技术进行疫苗研发，研发实力得到同行及上下游企业高度认可。"
  });

  assert.equal(result.竞争对手, "当前来源未找到相关可确认信息，需补充材料或人工核验。");
});
