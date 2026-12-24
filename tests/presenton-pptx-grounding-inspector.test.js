"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  findMissingSlideTitles,
  findUnexpectedNumbers,
  inspectPresentonPptxGrounding
} = require("../report/pptx/presenton-pptx-grounding-inspector.js");
const {
  createEntryPresentationVcRenderer
} = require("../report/pptx/entry-presentation-vc-renderer.js");

const MONTHLY_TITLE = "AI 行业投融资月度趋势观察（2026-07-02 至 2026-08-01）";

test("local renderer accepts the canonical display title for a monthly report cover", () => {
  const plan = { slides: [{ kind: "cover", title: MONTHLY_TITLE }] };

  const missing = findMissingSlideTitles(plan, [
    "AI 行业投融资月报 2026-07-02 — 2026-08-01"
  ], { renderer: "pptxgenjs" });

  assert.deepEqual(missing, []);
});

test("Presenton still requires the exact planned slide title", () => {
  const plan = { slides: [{ kind: "cover", title: MONTHLY_TITLE }] };

  const missing = findMissingSlideTitles(plan, ["AI 行业投融资月报"], {
    renderer: "presenton"
  });

  assert.deepEqual(missing, [MONTHLY_TITLE]);
});

test("Presenton still rejects numbers that were not provided by the plan", () => {
  const missing = findUnexpectedNumbers("2 页报告", "2 页报告 42 亿元", 2);

  assert.deepEqual(missing, ["42"]);
});

test("local renderer does not relax titles on content slides", () => {
  const plan = { slides: [{ kind: "bullets", title: "本月核心判断" }] };

  const missing = findMissingSlideTitles(plan, ["本月市场概览"], {
    renderer: "pptxgenjs"
  });

  assert.deepEqual(missing, ["本月核心判断"]);
});

test("grounding inspection accepts a locally rendered monthly report", async () => {
  const plan = {
    slides: [
      { kind: "cover", title: MONTHLY_TITLE, subtitle: "月度资本结构观察" },
      { kind: "sources", title: "来源说明", sources: [], note: "基于已发布报告生成。" }
    ]
  };
  const buffer = await createEntryPresentationVcRenderer().render(plan);

  const result = await inspectPresentonPptxGrounding(buffer, plan, {
    renderer: "pptxgenjs"
  });

  assert.equal(result.ok, true, result.error);
});
