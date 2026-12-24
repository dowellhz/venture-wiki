"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createWeeklyFinancingPriorReportService,
  extractInvestmentSections
} = require("../weekly-financing/weekly-financing-prior-report-service.js");

test("weekly prior report service selects the latest earlier digest for the same variant", async () => {
  const files = new Map([
    ["/data/ai_old/digest.json", {
      id: "ai_old",
      variant: "ai",
      from: "2026-07-20",
      to: "2026-07-26",
      reportPeriod: { kind: "weekly" },
      investmentThemes: { themes: [{ id: "t1", name: "Agent 工作流", oneSentenceThesis: "Agent 进入核心工作流", confidence: 0.7 }] }
    }],
    ["/data/ai_latest/digest.json", {
      id: "ai_latest",
      variant: "ai",
      from: "2026-07-27",
      to: "2026-08-02",
      reportPeriod: { kind: "weekly" },
      investmentThemes: { themes: [{ id: "t2", name: "推理基础设施", oneSentenceThesis: "单位经济性成为分化变量", confidence: 0.8 }] }
    }],
    ["/data/healthcare/digest.json", { id: "healthcare", variant: "healthcare", from: "2026-07-27", to: "2026-08-02" }],
    ["/data/ai_latest/research-report.md", [
      "# 本周核心行业判断",
      "推理基础设施判断延续。",
      "# 行业阶段与关键变量",
      "推理成本成为关键变量。",
      "# 行业机会地图",
      "推理基础设施存在结构性机会。",
      "# 事件与来源附录",
      "- https://example.com"
    ].join("\n")]
  ]);
  const storage = {
    join: (...parts) => parts.join("/").replace(/\/{2,}/g, "/"),
    listDirectories: async () => ["ai_old", "ai_latest", "healthcare"].map((name) => ({ name, path: `/data/${name}` })),
    readJson: async (path, fallback) => files.has(path) ? files.get(path) : fallback,
    readText: async (path, fallback) => files.has(path) ? files.get(path) : fallback
  };
  const service = createWeeklyFinancingPriorReportService({ storage, dataDir: "/data" });

  const result = await service.loadPriorContext({ variant: "ai", from: "2026-08-03" });

  assert.equal(result.ok, true);
  assert.equal(result.context.available, true);
  assert.equal(result.context.digestId, "ai_latest");
  assert.equal(result.context.themes[0].name, "推理基础设施");
  assert.match(result.context.reportExcerpt, /推理基础设施判断延续/);
  assert.match(result.context.reportExcerpt, /推理成本成为关键变量/);
  assert.match(result.context.reportExcerpt, /结构性机会/);
  assertTextFragment(result.context.reportExcerpt, "example.com", false);
  assert.equal(result.context.history.length, 2);
  assert.equal(result.context.history[0].digestId, "ai_latest");
  assert.equal(result.context.history[1].digestId, "ai_old");
});

test("weekly prior report service treats missing history as a nonblocking baseline state", async () => {
  const service = createWeeklyFinancingPriorReportService({
    dataDir: "/data",
    storage: {
      join: (...parts) => parts.join("/"),
      listDirectories: async () => [],
      readJson: async (_path, fallback) => fallback
    }
  });

  const result = await service.loadPriorContext({ variant: "ai", from: "2026-08-03" });

  assert.equal(result.ok, true);
  assert.equal(result.context.available, false);
  assert.deepEqual(result.context.history, []);
  assert.match(result.context.warning, /没有找到上一期/);
});

test("investment section extraction supports legacy and investor-brief reports", () => {
  const excerpt = extractInvestmentSections([
    "# 摘要",
    "旧摘要。",
    "# 投资含义与反向证据",
    "旧判断。",
    "# 参考来源",
    "- https://example.com"
  ].join("\n"));

  assert.match(excerpt, /旧摘要/);
  assert.match(excerpt, /旧判断/);
  assertTextFragment(excerpt, "example.com", false);
});
