"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildWeeklyInvestmentHistoricalBaseline,
  summarizeThemeWindow
} = require("../weekly-financing/weekly-financing-investment-theme-step.js");

test("weekly investment baseline summarizes four and twelve week theme persistence", () => {
  const history = Array.from({ length: 6 }, (_, index) => ({
    digestId: `digest_${index + 1}`,
    to: `2026-09-${String(28 - (index * 7)).padStart(2, "0")}`,
    themes: [
      { id: "inference", name: "推理基础设施", thesis: "推理成本下移", confidence: 0.8 },
      ...(index < 2 ? [{ id: "agent", name: "Agent 工作流", thesis: "进入生产", confidence: 0.7 }] : [])
    ]
  }));
  const digest = {
    priorWeekContext: {
      available: true,
      digestId: "digest_1",
      from: "2026-09-22",
      to: "2026-09-28",
      themes: history[0].themes,
      history
    },
    financingGrowth: {
      buckets: [
        { from: "2026-09-15", to: "2026-09-21", eventCount: 4 },
        { from: "2026-09-22", to: "2026-09-28", eventCount: 6 }
      ]
    }
  };

  const baseline = buildWeeklyInvestmentHistoricalBaseline(digest);

  assert.equal(baseline.available, true);
  assert.equal(baseline.themeWindows.fourWeeks.reportCount, 4);
  assert.equal(baseline.themeWindows.twelveWeeks.reportCount, 6);
  assert.equal(baseline.themeWindows.fourWeeks.themes[0].name, "推理基础设施");
  assert.equal(baseline.themeWindows.fourWeeks.themes[0].appearances, 4);
  assert.equal(baseline.themeWindows.twelveWeeks.themes[0].appearances, 6);
});

test("theme window uses stable id and keeps the latest thesis", () => {
  const summary = summarizeThemeWindow([
    { to: "2026-10-04", themes: [{ id: "theme_a", name: "新名称", thesis: "最新判断", confidence: 0.9 }] },
    { to: "2026-09-27", themes: [{ id: "theme_a", name: "旧名称", thesis: "旧判断", confidence: 0.6 }] }
  ], 4);

  assert.deepEqual(summary.themes[0], {
    id: "theme_a",
    name: "新名称",
    appearances: 2,
    latestConfidence: 0.9,
    latestThesis: "最新判断",
    latestPeriod: "2026-10-04",
    earliestPeriod: "2026-09-27"
  });
});
