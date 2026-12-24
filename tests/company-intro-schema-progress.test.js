const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCompanyIntroDataFromSections,
  normalizeCompanyIntroData,
  renderCompanyIntroData
} = require("../company/model/company-intro-schema.js");

test("company intro keeps progress prose and ignores object dumps", () => {
  const data = normalizeCompanyIntroData({
    oneLine: { content: "川土微是一家高端模拟芯片设计公司。" },
    customers: { 代表客户: "比亚迪、上汽集团", 客户反馈: "车规客户导入中" },
    progress: {
      content: "2024年营收4.12亿元，净利润1100万元。2025年前三季度营收44,343.19万元，同比增长54.61%，净利润3,144.67万元。2025年7月完成股改。"
    },
    financing: {
      rounds: [
        { round: "当前来源未找到相关可确认信息，需补充材料或人工核验。 本轮pre-IPO轮计划按投后36.34亿人民币综合估值" },
        { date: "2023年8月", round: "D轮", amount: "2.93亿人民币", investors: "先进制造业基金二期等", valuation: "投后估值41.9亿人民币" }
      ]
    }
  });

  const rendered = renderCompanyIntroData(data);
  assert.doesNotMatch(rendered, /\[object Object]/);
  assert.match(rendered, /代表客户：比亚迪、上汽集团/);
  assert.doesNotMatch(rendered, /\| 年份 \| 营收 \| 净利润 \| 增幅 \|/);
  assert.match(rendered, /2025年前三季度：营收44,343\.19万元，净利润3,144\.67万元，增幅54\.61%。/);
  assert.match(rendered, /2025年7月完成股改/);
  assert.doesNotMatch(rendered, /当前来源未找到相关可确认信息/);
  assert.match(rendered, /最近一轮为2023年8月 D轮，融资金额2\.93亿人民币，投后估值41\.9亿人民币/);
  assert.doesNotMatch(rendered, /\| 年份 \| 轮次 \| 投资方 \| 融资金额 \| 投后估值 \|/);
});

test("company intro progress renders ordered optional sub-sections", () => {
  const rendered = renderCompanyIntroData({
    progress: {
      overall: "报告期内公司收入规模持续扩大。",
      financialMetrics: "2025年1-9月营业收入116,749.01万元，扣非后净利润43,061.23万元。",
      productTechProjects: "G1人形机器人完成电驱原地侧空翻。",
      issuesRisks: "公司提示机器人行业技术迭代快、竞争激烈。"
    }
  });

  assert.match(rendered, /1. 经营进展/);
  assert.match(rendered, /总体经营情况：报告期内公司收入规模持续扩大。/);
  assert.match(rendered, /经营指标概述：2025年1-9月营业收入116,749.01万元/);
  assert.match(rendered, /产品\/技术\/项目进展：G1人形机器人完成电驱原地侧空翻。/);
  assert.match(rendered, /存在问题及风险：公司提示机器人行业技术迭代快、竞争激烈。/);
  assert.doesNotMatch(rendered, /主营业务进展/);
  assert.doesNotMatch(rendered, /市场与客户拓展/);
  assert.doesNotMatch(rendered, /内部管理与团队建设/);
  assert.doesNotMatch(rendered, /下一步工作计划/);
});

test("company intro progress removes repeated generated sentences", () => {
  const fundingUpdate = "Moment FinTech近日宣布完成2200万美元A轮融资，由AlphaCode Venture Partners领投。";
  const data = normalizeCompanyIntroData({
    progress: {
      overall: `${fundingUpdate} ${fundingUpdate}`
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.equal(data.progress.overall, fundingUpdate);
  assert.equal(rendered.match(/Moment FinTech近日宣布完成2200万美元A轮融资/g)?.length, 1);
});

test("company intro progress drops missing placeholder sub-sections", () => {
  const rendered = renderCompanyIntroData({
    progress: {
      overall: "2026年6月25日，公司宣布获得6000万美元融资，用于扩展AI自动化薪资、合规和HR平台。",
      mainBusiness: "暂无具体信息",
      financialMetrics: "暂无量化数据",
      marketCustomers: "暂无具体信息",
      productTechProjects: "暂无具体信息",
      managementTeam: "暂无具体信息",
      issuesRisks: "参见风险与问题",
      nextPlan: "扩展平台以服务更多客户。"
    }
  });

  assert.match(rendered, /总体经营情况：2026年6月25日/);
  assert.match(rendered, /下一步工作计划：扩展平台以服务更多客户。/);
  assert.doesNotMatch(rendered, /主营业务进展/);
  assert.doesNotMatch(rendered, /经营指标概述/);
  assert.doesNotMatch(rendered, /市场与客户拓展/);
  assert.doesNotMatch(rendered, /产品\/技术\/项目进展/);
  assert.doesNotMatch(rendered, /内部管理与团队建设/);
  assert.doesNotMatch(rendered, /存在问题及风险/);
  assert.doesNotMatch(rendered, /暂无/);
  assert.doesNotMatch(rendered, /参见风险与问题/);
});

test("company intro progress financial metrics render as prose instead of table", () => {
  const rendered = renderCompanyIntroData({
    progress: {
      financialMetrics: [
        "| 指标 | 2024年 | 2025年 |",
        "| --- | --- | --- |",
        "| 营收 | 1亿元 | 2亿元 |",
        "| 毛利率 | 55% | 60% |"
      ].join("\n")
    }
  });

  assert.match(rendered, /经营指标概述/);
  assert.match(rendered, /营收/);
  assert.match(rendered, /2亿元/);
  assert.doesNotMatch(rendered, /\| 指标 \|/);
  assert.doesNotMatch(rendered, /\| --- \|/);
});

test("company intro data extracts progress subsections from compact labels", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "鼎泰药物",
    summary: "鼎泰药物是一家CRO。",
    sections: {
      经营进展: "财务指标情况：2025上半年营收6471.2万元。总体经营情况：业务持续推进。"
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.match(rendered, /总体经营情况：业务持续推进。/);
  assert.match(rendered, /经营指标概述：2025上半年：营收6471.2万元。/);
});

test("company intro builder does not copy financial table into progress", () => {
  const data = buildCompanyIntroDataFromSections({
    title: "星辰天合",
    summary: "星辰天合是一家软件定义存储公司。",
    sections: {
      财务与经营数据: [
        "| 指标 | 2023年 | 2024年 |",
        "| --- | --- | --- |",
        "| 收入 | 1亿元 | 2亿元 |"
      ].join("\n")
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.doesNotMatch(rendered, /经营指标概述/);
  assert.doesNotMatch(rendered, /\| 指标 \|/);
  assert.doesNotMatch(rendered, /收入 \| 1亿元/);
});
