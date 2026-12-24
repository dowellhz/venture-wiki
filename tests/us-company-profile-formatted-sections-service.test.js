"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildUsCompanyFormattedSections } = require("../us-company/profile-formatted-sections-service.js");

test("US formatted sections returns empty output for absent data", () => {
  assert.deepEqual(buildUsCompanyFormattedSections(), {});
  assert.deepEqual(buildUsCompanyFormattedSections({ formattedSections: [] }), {});
  assert.deepEqual(buildUsCompanyFormattedSections({ formattedSections: "bad" }), {});
});

test("US formatted sections builds basic info and financing rounds from company fields", () => {
  const result = buildUsCompanyFormattedSections({
    title: "Acme", fundingDate: "2026年", fundingRound: "Seed", fundingAmount: "$10M",
    investors: "Fund A", valuation: "$50M", useOfFunds: "产品研发"
  }, {}, { basicInfo: { 公司名称: "Acme", CEO: "Alice" } });
  assert.equal(result["公司基本信息"].kind, "basicInfoData");
  assert.equal(result["公司基本信息"].fields.CEO, "Alice");
  assert.equal(result["本轮融资"].rounds[0].amount, "$10M");
  assert.equal(result["融资历史"].rounds[0].investors, "Fund A");
});

test("US formatted sections sanitizes existing financing and drops placeholder-only rounds", () => {
  const result = buildUsCompanyFormattedSections({ formattedSections: {
    "本轮融资": {
      kind: "financingData", section: "本轮融资", rounds: [
        { date: "暂无", round: "未知", amount: "-", investors: "N/A" },
        { date: "2026", round: "A轮", amount: "$5M", investors: "Fund" }
      ]
    },
    "融资历史": { kind: "financingData", rounds: [] }
  } });
  assert.equal(result["本轮融资"].rounds.length, 1);
  assert.equal(result["本轮融资"].rounds[0].round, "A轮");
  assert.equal(result["融资历史"], undefined);
});

test("US formatted sections parses financing text when structured rounds are absent", () => {
  const result = buildUsCompanyFormattedSections({}, {
    "本轮融资": "| 时间 | 轮次 | 金额 | 投资方 |\n| --- | --- | --- | --- |\n| 2026年 | A轮 | $8M | Fund A |",
    "融资历史": ""
  });
  assert.equal(result["本轮融资"].rounds[0].amount, "$8M");
  assert.equal(result["融资历史"], undefined);
});

test("US formatted sections lets structured funding events replace stale financing tables", () => {
  const result = buildUsCompanyFormattedSections({
    fundingEvents: [{ date: "2026-07-07", round: "Series B", amount: "$134M", investors: "Prelude Ventures, JERA" }],
    formattedSections: {
      融资历史: { kind: "financingData", rounds: [{ date: "2026年7月", round: "B轮", investors: "首次关闭" }] }
    }
  });
  assert.equal(result.融资历史.rounds[0].investors, "Prelude Ventures, JERA");
});

test("US financing history follows round progression before event dates", () => {
  const result = buildUsCompanyFormattedSections({
    fundingEvents: [
      { date: "2022-03-01", round: "Series A", amount: "$8M" },
      { date: "2025-02-01", round: "Seed", amount: "$3M" },
      { date: "2024-01-01", round: "Seed", amount: "$1M" }
    ]
  });

  assert.deepEqual(result.融资历史.rounds.map((round) => [round.round, round.date]), [
    ["种子轮", "2024-01-01"],
    ["种子轮", "2025-02-01"],
    ["A轮", "2022-03-01"]
  ]);
  assert.equal(result.本轮融资.rounds[0].date, "2025-02-01");
});
