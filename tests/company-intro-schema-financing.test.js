const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildCanonicalCompanyIntro
} = require("../company/model/company-intro-builder.js");
const {
  buildCompanyIntroDataFromSections,
  mergeCompanyIntroData,
  normalizeCompanyIntroData,
  renderCompanyIntroData
} = require("../company/model/company-intro-schema.js");

test("canonical company intro keeps AI financing above section parser fallback", () => {
  const result = buildCanonicalCompanyIntro({
    title: "德比软件",
    companyIntroData: {
      financing: {
        rounds: [
          { date: "2016年01月", round: "D轮", amount: "数百万美元", investors: "示例创投" }
        ]
      }
    },
    sections: {
      融资历史: [
        "2016年01月｜D轮｜金额：数百万美元｜投资方：示例创投",
        "2016年01月｜D轮｜金额：数百万美元｜投资方：示例创投",
        "2016年01月｜D轮｜金额：数百万美元｜投资方：示例创投"
      ].join("\n")
    }
  });

  assert.equal(result.companyIntroData.financing.rounds.length, 1);
  assert.equal(result.companyIntroData.financing.rounds[0].round, "D轮");
});

test("company intro financing summary selects latest round by date instead of array position", () => {
  const rendered = renderCompanyIntroData(normalizeCompanyIntroData({
    financing: {
      rounds: [
        { date: "2025年6月", round: "A轮", amount: "1.4亿美元" },
        { date: "2026年7月", round: "B轮", amount: "6500万美元" },
        { date: "2024年", round: "种子轮", investors: "SV Health Investors、ICG" }
      ]
    }
  }));

  assert.match(rendered, /最近一轮为2026年7月 B轮，融资金额6500万美元/);
  assert.doesNotMatch(rendered, /最近一轮为2024年 种子轮/);
});

test("company intro financing retains an evidence-backed sparse round and ranks angel plus as latest", () => {
  const result = buildCanonicalCompanyIntro({
    title: "星络互联",
    companyIntroData: {
      financing: {
        rounds: [
          { round: "天使+轮", sourceRefs: [{ sourceId: "source_star", quote: "连续完成天使轮及天使+轮融资" }] },
          { round: "天使轮", amount: "亿元人民币", investors: "天津市各级政府类引导基金" }
        ]
      }
    }
  });

  assert.deepEqual(result.companyIntroData.financing.rounds.map((round) => round.round), ["天使+轮", "天使轮"]);
  assert.match(result.companyIntro, /检索到 2 轮融资记录/u);
  assert.match(result.companyIntro, /最近一轮为天使\+轮/u);
});

test("canonical company intro does not let financing news replace structured company intro", () => {
  const result = buildCanonicalCompanyIntro({
    title: "杉岩数据",
    summary: "企业级存储服务商杉岩数据获 1.5 亿元 B+ 轮融资，融资金额 1.5 亿元。",
    companyIntro: "企业级存储服务商杉岩数据获 1.5 亿元 B+ 轮融资 杉岩数据今日宣布获得 B+ 轮融资，融资金额 1.5 亿元。",
    sections: {
      公司简介: "企业级存储服务商杉岩数据获 1.5 亿元 B+ 轮融资。",
      核心业务: "杉岩数据是一家企业级软件定义存储产品和解决方案提供商，提供大数据智能存储产品。",
      商业模式: "公司采用直销与渠道合作相结合的营销模式。"
    }
  });

  assert.doesNotMatch(result.companyIntro, /^1\. 一句话简介[\s\S]*B\+ 轮融资/);
  assert.match(result.companyIntro, /产品与服务/);
  assert.match(result.companyIntro, /企业级软件定义存储产品和解决方案/);
  assert.match(result.companyIntro, /商业模式/);
});

test("company intro parser treats financing info heading as financing module", () => {
  const data = normalizeCompanyIntroData([
    "1. 一句话简介",
    "测试公司是一家企业服务公司。",
    "",
    "5. 经营进展",
    "总体经营情况：业务持续推进。",
    "",
    "6. 融资信息",
    "时间：2026-07-02；金额：34 billion won"
  ].join("\n"));

  assert.equal(data.progress.overall, "业务持续推进。");
  assert.match(data.financing.content, /时间：2026-07-02/);
  assert.match(data.financing.content, /金额：34 billion won/);
  assert.doesNotMatch(data.progress.overall, /融资信息|34 billion won/);
});

test("company intro financing drops summary rows and placeholder rounds", () => {
  const data = normalizeCompanyIntroData({
    financing: {
      rounds: [
        { date: "公司披露或检索到 5 轮融资记录； 最近一轮为2025年3月 轮次。", round: "" },
        { date: "2025年3月", round: "轮次", amount: "" },
        { date: "2025年3月", round: "IPO", amount: "12.55亿港元", investors: "公开发售" }
      ]
    }
  });

  assert.deepEqual(data.financing.rounds, [
    { date: "2025年3月", round: "IPO", amount: "12.55亿港元", investors: "公开发售", valuation: "" }
  ]);
});

test("company intro financing parses single-line pseudo markdown tables", () => {
  const data = normalizeCompanyIntroData({
    financing: {
      content: "| 时间 | 轮次 | 金额 | 投资方 | 估值 | | --- | --- | --- | --- | --- | | 2026年6月 | - | $60M | 未披露 | - | | 时间 | 轮次 | 金额 | 投资方 | 估值 | 资金用途 | | --- | --- | --- | --- | --- | --- | | 2026年6月 | 未披露 | $60M | 未披露 | 未披露 | 扩展AI自动化薪资、合规和HR平台 |"
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.equal(data.financing.content, undefined);
  assert.equal(data.financing.rounds.length, 1);
  assert.match(rendered, /公司披露或检索到 1 轮融资记录/);
  assert.match(rendered, /融资金额\$60M/);
  assert.doesNotMatch(rendered, /\| 时间 \|/);
});

test("company intro financing parses strategic investment compact tables without stale content", () => {
  const data = normalizeCompanyIntroData({
    financing: {
      content: "| 时间 | 轮次 | 金额 | 投资方 | 估值 | | --- | --- | --- | --- | --- | | 2026年7月5日 | 战略投资 | 50亿元 | 陆石投资、长发集团、诚通基金、东方资产、海通创新、深创投 | - | | 时间 | 轮次 | 金额 | 投资方 | 估值 | 资金用途 | | --- | --- | --- | --- | --- | --- | | 2026年7月5日 | 战略投资 | 50亿人民币 | 陆石投资领投，长发集团、诚通基金、东方资产等跟投，海通创新、深创投等老股东持续追加 | - | - |"
    }
  });
  const rendered = renderCompanyIntroData(data);

  assert.equal(data.financing.content, undefined);
  assert.equal(data.financing.rounds.length, 1);
  assert.equal(data.financing.rounds[0].round, "战略投资");
  assert.equal(data.financing.rounds[0].amount, "50亿人民币");
  assert.match(rendered, /主要投资方包括陆石投资领投/);
  assert.doesNotMatch(rendered, /\| 时间 \|/);
});

test("company intro financing parses missing-date B+ tables as structured rounds", () => {
  const result = buildCanonicalCompanyIntro({
    title: "中科原动力",
    sections: {
      本轮融资: [
        "| 时间 | 轮次 | 金额 | 股权投资方 | 估值 | 资金用途 |",
        "| --- | --- | --- | --- | --- | --- |",
        "| - | B+轮 | 数亿人民币 | 安徽奇瑞智能科技有限公司 | - | - |"
      ].join("\n"),
      融资历史: [
        "| 时间 | 轮次 | 金额 | 股权投资方 | 估值 |",
        "| --- | --- | --- | --- | --- |",
        "| - | B+轮 | 数亿人民币 | 安徽奇瑞智能科技有限公司 | - |"
      ].join("\n")
    }
  });

  assert.equal(result.companyIntroData.financing.content, undefined);
  assert.equal(result.companyIntroData.financing.rounds.length, 1);
  assert.equal(result.companyIntroData.financing.rounds[0].round, "B+轮");
  assert.match(result.companyIntro, /最近一轮为B\+轮，融资金额数亿人民币/);
  assert.doesNotMatch(result.companyIntro, /\|\s*(?:时间|---)\s*\|/);
});

test("company intro financing parses numbered round variants from compact tables", () => {
  const data = normalizeCompanyIntroData({
    financing: {
      content: "| 时间 | 轮次 | 金额 | 投资方 | 估值 | | --- | --- | --- | --- | --- | | - | A2轮 | 1亿元 | 甲资本 | - | | - | B1轮 | 2亿元 | 乙资本 | - | | - | B2轮 | 3亿元 | 丙资本 | - |"
    }
  });

  assert.equal(data.financing.content, undefined);
  assert.deepEqual(data.financing.rounds.map((round) => round.round), ["A2轮", "B1轮", "B2轮"]);
});

test("company intro financing merge drops stale missing content when sections provide rounds", () => {
  const data = mergeCompanyIntroData(
    {
      financing: {
        content: "当前来源未找到与「融资历史」相关的可确认信息， 当前来源未找到与「本轮融资」相关的可确认信息，"
      }
    },
    buildCompanyIntroDataFromSections({
      title: "Analemma",
      summary: "Analemma是一家全自动科研系统公司。",
      sections: {
        本轮融资: [
          "| 时间 | 轮次 | 金额 | 投资方 | 估值 | 资金用途 |",
          "| --- | --- | --- | --- | --- | --- |",
          "| - | 天使轮 | 数千万美元 | 红杉中国、高榕创投 | - | - |"
        ].join("\n"),
        融资历史: [
          "| 时间 | 轮次 | 金额 | 投资方 | 估值 |",
          "| --- | --- | --- | --- | --- |",
          "| 2025年-2026年 | 天使轮 | 数千万美元 | 红杉中国、高榕创投 | - |"
        ].join("\n")
      }
    })
  );

  assert.equal(data.financing.content, undefined);
  assert.equal(data.financing.rounds.length, 2);
  assert.equal(data.financing.rounds[0].round, "天使轮");
});
