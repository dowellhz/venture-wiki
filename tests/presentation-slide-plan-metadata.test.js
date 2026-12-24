"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  PRESENTATION_PLAN_SCHEMA_VERSION,
  applyPresentationPlanMetadata,
  normalizePresentationPlanMetadata
} = require("../report/pptx/presentation-slide-plan-metadata.js");
const {
  createEntryPresentationPlanCache
} = require("../report/pptx/entry-presentation-plan-cache.js");

function legacyPlan() {
  return {
    schemaVersion: 1,
    entryId: "medical_monthly",
    title: "医疗行业投融资月报",
    slides: [
      { kind: "cover", title: "医疗行业投融资月报" },
      { kind: "metrics", role: "market", title: "资本保持活跃", metrics: [{ value: "42 起" }] },
      { kind: "table", role: "deal", title: "重点交易", headers: ["公司"], rows: [["清普生物"]] },
      { kind: "bullets", role: "risk", title: "风险仍需验证", bullets: ["部分金额未披露"] },
      { kind: "sources", title: "来源说明", sources: [] }
    ]
  };
}

test("legacy presentation plans upgrade to stable schema v3 metadata", () => {
  const result = normalizePresentationPlanMetadata(legacyPlan(), {
    entry: { id: "medical_monthly", updatedAt: "2026-08-02T00:00:00.000Z" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan.schemaVersion, PRESENTATION_PLAN_SCHEMA_VERSION);
  assert.equal(result.plan.entryRevision, "2026-08-02T00:00:00.000Z");
  assert.deepEqual(result.plan.slides.map((slide) => slide.visualGroupId), [
    "opening",
    "market-signal",
    "deal-flow",
    "risk-review",
    "sources"
  ]);
  assert.ok(result.plan.slides.every((slide) => /^slide-[0-9a-f]{16}$/.test(slide.slideId)));
  assert.equal(new Set(result.plan.slides.map((slide) => slide.slideId)).size, result.plan.slides.length);
  assert.equal(result.plan.slides[1].layoutIntent.family, "metric-strip");
  assert.equal(result.plan.slides[2].layoutIntent.family, "table-dominant");
  assert.equal(result.plan.slides[3].layoutIntent.emphasis, "conclusion");
});

test("slide ids remain stable across visible copy edits and unrelated group insertion", () => {
  const before = applyPresentationPlanMetadata(legacyPlan(), {
    entry: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });
  const rewritten = structuredClone(legacyPlan());
  rewritten.slides[2].title = "大额交易定义本月资本坐标";
  rewritten.slides[2].rows = [["另一段经过核验的可见内容"]];
  const afterRewrite = applyPresentationPlanMetadata(rewritten, {
    entry: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });
  assert.deepEqual(afterRewrite.slides.map((slide) => slide.slideId), before.slides.map((slide) => slide.slideId));

  const inserted = structuredClone(legacyPlan());
  inserted.slides.splice(2, 0, {
    kind: "chart",
    role: "market",
    title: "轮次结构",
    series: [{ labels: ["A轮", "B轮"], values: [4, 2] }]
  });
  const afterInsert = applyPresentationPlanMetadata(inserted, {
    entry: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });
  const dealBefore = before.slides.find((slide) => slide.visualGroupId === "deal-flow");
  const dealAfter = afterInsert.slides.find((slide) => slide.visualGroupId === "deal-flow");
  assert.equal(dealAfter.slideId, dealBefore.slideId);
});

test("entry revision creates an explicit slide identity version boundary", () => {
  const first = applyPresentationPlanMetadata(legacyPlan(), {
    entry: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });
  const nextVersion = applyPresentationPlanMetadata(legacyPlan(), {
    entry: { updatedAt: "2026-08-03T00:00:00.000Z" }
  });

  assert.notDeepEqual(nextVersion.slides.map((slide) => slide.slideId), first.slides.map((slide) => slide.slideId));
});

test("layout intent accepts only controlled enums and strips non-layout payloads", () => {
  const plan = legacyPlan();
  plan.slides[1].layoutIntent = {
    family: "deal-focus",
    density: "ultra-dense",
    emphasis: "data",
    groupId: "清普生物融资9亿元",
    continuation: true,
    x: 1.25,
    color: "FF0000",
    visibleText: "不应进入页面"
  };
  const result = normalizePresentationPlanMetadata(plan, {
    entry: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });
  const slide = result.plan.slides[1];

  assert.equal(result.ok, true);
  assert.deepEqual(slide.layoutIntent, {
    family: "metric-strip",
    density: "sparse",
    emphasis: "data",
    groupId: "market-signal",
    continuation: true
  });
  assert.equal(slide.visualGroupId, "market-signal");
  assert.equal("x" in slide.layoutIntent, false);
  assert.equal("color" in slide.layoutIntent, false);
  assert.equal("visibleText" in slide.layoutIntent, false);
  assert.ok(result.warnings.some((item) => item.code === "unknown_layout_fields_removed"));
  assert.ok(result.warnings.some((item) => item.code === "unsupported_layout_family_downgraded"));
  assert.ok(result.warnings.some((item) => item.code === "invalid_layout_value_downgraded"));
});

test("duplicate and invalid supplied slide ids are deterministically rebuilt", () => {
  const plan = applyPresentationPlanMetadata(legacyPlan(), {
    entry: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });
  plan.slides[1].slideId = plan.slides[0].slideId;
  plan.slides[2].slideId = "unsafe-id";
  const result = normalizePresentationPlanMetadata(plan, {
    entry: { updatedAt: "2026-08-02T00:00:00.000Z" }
  });

  assert.equal(result.ok, true);
  assert.equal(new Set(result.plan.slides.map((slide) => slide.slideId)).size, plan.slides.length);
  assert.ok(result.warnings.some((item) => item.code === "duplicate_slide_id_rebuilt"));
  assert.ok(result.warnings.some((item) => item.code === "invalid_slide_id_rebuilt"));
});

test("presentation metadata rejects malformed plans through Result", () => {
  const result = normalizePresentationPlanMetadata({ title: "缺少 slides" });

  assert.equal(result.ok, false);
  assert.match(result.error, /requires a plan with slides/);
});

test("presentation plan cache uses the schema v3 boundary", () => {
  const cache = createEntryPresentationPlanCache();
  const key = cache.keyFor({ id: "entry_1", updatedAt: "2026-08-02T00:00:00.000Z" }, "vc-light");

  assert.match(key, /:v3$/);
});
