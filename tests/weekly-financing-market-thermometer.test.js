"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { renderMarketThermometer } = require("../weekly-financing/weekly-financing-market-thermometer.js");

test("market thermometer exposes raw and mega-deal-adjusted amounts", () => {
  const events = [
    { companyName: "Mega AI", financingAmount: "8亿元", financingRound: "C轮" },
    { companyName: "Seed AI", financingAmount: "1亿元", financingRound: "天使轮" }
  ];
  const lines = renderMarketThermometer(events, [events[1]], [events[0]], {
    buckets: [{ eventCount: 2 }, { eventCount: 4 }, { eventCount: 6 }, { eventCount: 8 }]
  });
  const markdown = lines.join("\n");

  assert.match(markdown, /约 9 亿元/);
  assert.match(markdown, /剔除 Mega AI 后约 1 亿元/);
  assert.match(markdown, /四周均值 5 起/);
  assert.match(markdown, /早期融资 \| 1 起/);
});

test("market thermometer keeps the raw total when no deal dominates", () => {
  const events = [
    { companyName: "A", financingAmount: "4亿元", financingRound: "B轮" },
    { companyName: "B", financingAmount: "4亿元", financingRound: "B轮" },
    { companyName: "C", financingAmount: "2亿元", financingRound: "B轮" }
  ];
  const markdown = renderMarketThermometer(events, events, []).join("\n");

  assert.match(markdown, /约 10 亿元/);
  assert.match(markdown, /没有单笔占比超过 50% 的事件/);
});
