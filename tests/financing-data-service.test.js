const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FINANCING_HISTORY_SECTION,
  CURRENT_FINANCING_SECTION,
  buildFinancingSectionData,
  financingDataToMarkdownText,
  hasValidFinancingData,
  normalizeFinancingEvents,
  scoreFinancingData
} = require("../company/formatting/company-financing-data-service.js");
const { normalizeFinancingRound } = require("../normalizers/financing-normalizer.js");

test("financing round normalizer canonicalizes compact numbered rounds", () => {
  assert.equal(normalizeFinancingRound("A1轮"), "A-1轮");
  assert.equal(normalizeFinancingRound("B2+轮"), "B-2+轮");
});

function aiFinancingData(section, rounds) {
  return {
    kind: "financingData",
    section,
    events: rounds.map((round) => ({ type: "financing_round", ...round }))
  };
}

test("financing data service normalizes AI financing history JSON rounds", () => {
  const data = buildFinancingSectionData("", aiFinancingData(FINANCING_HISTORY_SECTION, [
    { date: "2024年", round: "A轮", amount: "1亿元", investors: "示例创投、红杉", valuation: "投后10亿元" },
    { date: "2025年", round: "B轮", amount: "2亿元", investors: "高瓴资本" }
  ]), { section: FINANCING_HISTORY_SECTION });

  assert.equal(data.kind, "financingData");
  assert.equal(data.section, FINANCING_HISTORY_SECTION);
  assert.equal(data.rounds.length, 2);
  assert.deepEqual(data.rounds[0], {
    date: "2024年",
    round: "A轮",
    amount: "1亿元",
    equityInvestors: "示例创投、红杉",
    investors: "示例创投、红杉",
    valuation: "投后10亿元"
  });
  assert.equal(hasValidFinancingData(data, { section: FINANCING_HISTORY_SECTION }), true);
  assert.equal(scoreFinancingData(data, { section: FINANCING_HISTORY_SECTION }).rows, 2);
});

test("financing data service keeps existing AI structure above markdown parser", () => {
  const existing = aiFinancingData(FINANCING_HISTORY_SECTION, [{
    date: "2026年6月29日",
    round: "B轮",
    amount: "4亿人民币",
    investors: "美团龙珠、嘉宾资本"
  }]);
  const data = buildFinancingSectionData(`
| 时间 | 轮次 | 金额 | 投资方 | 估值 |
| --- | --- | --- | --- | --- |
| 2025年6月 | B轮 | 4亿人民币 | 脏投资方 | - |
| 2025年6月 | B轮 | 4亿人民币 | 脏投资方 | - |
`, existing, { section: FINANCING_HISTORY_SECTION });

  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].date, "2026年6月29日");
  assert.equal(data.rounds[0].investors, "美团龙珠、嘉宾资本");
});

test("financing data service keeps valuation out of amount column", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [{
    date: "2026年7月",
    round: "Pre-A轮",
    amount: "106亿元",
    investors: "龙芯创投、中科创星、经纬创投",
    valuation: "投后估值106亿元",
    useOfFunds: "建设第三代球形环氢硼聚变装置"
  }]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].amount || "", "");
  assert.equal(data.rounds[0].valuation, "投后估值106亿元");
  assert.doesNotMatch(financingDataToMarkdownText(data), /\| 106亿元 \| 龙芯创投/);
  assert.match(financingDataToMarkdownText(data), /\| - \| 龙芯创投、中科创星、经纬创投 \| 投后估值106亿元 \|/);
});

test("financing data service drops relative financing dates", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [{
    date: "今日",
    round: "种子轮",
    amount: "1250万美元",
    investors: "Speedinvest、B Capital",
    useOfFunds: "构建 AI 代理网络搜索基础设施"
  }]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].date || "", "");
  assert.doesNotMatch(financingDataToMarkdownText(data), /今日/);
});

test("financing data service keeps IPO as current financing event", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [{
    date: "2026年",
    round: "IPO",
    amount: "募资4.2亿元",
    investors: "战略投资者",
    useOfFunds: "研发和制造基地"
  }]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.section, CURRENT_FINANCING_SECTION);
  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].round, "IPO");
  assert.equal(data.rounds[0].amount, "募资4.2亿元");
});

test("financing data service keeps IPO events in financing history", () => {
  const data = buildFinancingSectionData("", aiFinancingData(FINANCING_HISTORY_SECTION, [
    { date: "2020年9月", round: "C轮", amount: "3.188亿美元", investors: "腾讯、红杉、软银、谷歌" },
    { date: "2024年6月", round: "IPO" }
  ]), { section: FINANCING_HISTORY_SECTION });

  assert.equal(data.rounds.length, 2);
  assert.equal(data.rounds[0].round, "C轮");
  assert.equal(data.rounds[1].round, "IPO");
  assert.match(financingDataToMarkdownText(data), /IPO/);
});

test("financing data service keeps pre-IPO financing rounds", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [{
    date: "2026年",
    round: "Pre-IPO轮",
    amount: "4.2亿元",
    investors: "战略投资者",
    useOfFunds: "研发和市场拓展"
  }]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.section, CURRENT_FINANCING_SECTION);
  assert.equal(data.rounds[0].round, "Pre-IPO轮");
  assert.equal(data.rounds[0].amount, "4.2亿元");
});

test("financing data service keeps disclosed first financing without guessing a standard stage", () => {
  const data = buildFinancingSectionData("", aiFinancingData(FINANCING_HISTORY_SECTION, [{
    date: "2026年8月13日",
    round: "首轮融资",
    valuation: "投后估值超3亿元"
  }]), { section: FINANCING_HISTORY_SECTION });

  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].round, "首轮融资");
  assert.equal(data.rounds[0].valuation, "投后估值超3亿元");
  assert.doesNotMatch(financingDataToMarkdownText(data), /种子轮|天使轮/);
});

test("financing event normalization preserves explicit generic financing rounds", () => {
  const events = normalizeFinancingEvents({
    events: [
      { type: "financing_round", date: "2026年8月", round: "首轮融资" },
      { type: "financing_round", date: "2027年2月", round: "新一轮融资" }
    ]
  }, { section: FINANCING_HISTORY_SECTION });

  assert.deepEqual(events.map((event) => event.type), ["financing_round", "financing_round"]);
  assert.deepEqual(events.map((event) => event.round), ["首轮融资", "新一轮融资"]);
});

test("financing event normalization separates partnerships from financing rounds", () => {
  const events = normalizeFinancingEvents({
    events: [
      { date: "2025年8月", type: "financing_round", round: "合作订单", amount: "470亿港元", title: "与DoveTree完成管线合作签约" },
      { date: "2020年9月", round: "C轮", amount: "3.188亿美元", investors: "腾讯、红杉、软银、谷歌" }
    ]
  }, { section: FINANCING_HISTORY_SECTION });

  assert.equal(events[0].type, "partnership");
  assert.equal(events[1].type, "financing_round");
  const data = buildFinancingSectionData(null, { kind: "financingData", section: FINANCING_HISTORY_SECTION, events });
  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].round, "C轮");
});

test("financing data service picks IPO as latest current financing event", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [
    { date: "2020年9月", round: "C轮", amount: "3.188亿美元", investors: "腾讯、红杉、软银、谷歌" },
    { date: "2024年6月", round: "IPO" }
  ]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].date, "2024年6月");
  assert.equal(data.rounds[0].round, "IPO");
});

test("financing data service keeps current completed financing use of funds", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [{
    date: "2026年",
    round: "D轮",
    amount: "4.2亿元",
    investors: "战略投资者",
    useOfFunds: "研发和制造基地"
  }]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.section, CURRENT_FINANCING_SECTION);
  assert.equal(data.rounds[0].useOfFunds, "研发和制造基地");
  assert.match(financingDataToMarkdownText(data, { section: CURRENT_FINANCING_SECTION }), /资金用途/);
  assert.match(financingDataToMarkdownText(data, { section: CURRENT_FINANCING_SECTION }), /研发和制造基地/);
});

test("financing data service keeps only latest round for current financing", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [
    { date: "2021年", round: "A轮", amount: "1亿元", investors: "早期资本" },
    { date: "2024年", round: "B轮", amount: "2亿元", investors: "成长资本" },
    { date: "2026年6月", round: "D轮", amount: "数亿元", investors: "最新资本", useOfFunds: "研发和市场拓展" }
  ]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.section, CURRENT_FINANCING_SECTION);
  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].date, "2026年6月");
  assert.equal(data.rounds[0].round, "D轮");
  assert.equal(data.rounds[0].investors, "最新资本");
  assert.doesNotMatch(financingDataToMarkdownText(data, { section: CURRENT_FINANCING_SECTION }), /早期资本/);
});

test("financing data service prefers an undated higher round over an older dated round", () => {
  const data = buildFinancingSectionData("", aiFinancingData(CURRENT_FINANCING_SECTION, [
    { date: "2024年9月", round: "B轮", amount: "超亿元", investors: "国投招商" },
    { round: "C轮", investors: "招商局资本、深圳担保集团" }
  ]), { section: CURRENT_FINANCING_SECTION });

  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].round, "C轮");
  assert.equal(data.rounds[0].date, undefined);
});

test("financing data service parses compact financing prose as fallback", () => {
  const data = buildFinancingSectionData("2025年｜A+轮｜金额：近10亿元｜投资方：阿里云、国科投资", null, { section: FINANCING_HISTORY_SECTION });

  assert.equal(data.rounds.length, 1);
  assert.equal(data.rounds[0].date, "2025年");
  assert.equal(data.rounds[0].round, "A+轮");
  assert.equal(data.rounds[0].amount, "近10亿元");
  assert.equal(data.rounds[0].investors, "阿里云、国科投资");
});
