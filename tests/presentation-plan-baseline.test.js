"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  comparePresentationPlanBaselines,
  createPresentationPlanBaseline
} = require("../report/pptx/presentation-plan-baseline.js");
const {
  createEntryPresentationVcRenderer
} = require("../report/pptx/entry-presentation-vc-renderer.js");
const {
  inspectPptxBuffer
} = require("../report/pptx/pptx-render-inspector.js");
const {
  createPresentationQualityGateService
} = require("../report/pptx/presentation-quality-gate-service.js");
const {
  createPresentationBaselineFixtures
} = require("./helpers/presentation-baseline-fixtures.js");

test("presentation baselines cover four stable local report types without external services", () => {
  const fixtures = createPresentationBaselineFixtures();
  const expectedHashes = {
    aiMonthly: "375db8d06c7e9ec7074f318d7f16a50af62773c0b17f07fb54fb15eaad6e5326",
    medicalMonthly: "702f425611c1c9caa851949b110f5e65c60894441b2d09da788397eb0c3ca614",
    medicalWeekly: "1647a9115c8bdab856208c42c1b502f1d3b53eeb8cfd9d27457f16d90faa1d4b",
    genericIndustry: "df169ce0d907a02814519ea91ddb4bef80cad94383a3a44e31d803e40861e8d3"
  };

  for (const [fixtureName, plan] of Object.entries(fixtures)) {
    const result = createPresentationPlanBaseline(plan, { generationDurationMs: 125 });

    assert.equal(result.ok, true, fixtureName);
    assert.equal(result.baseline.slideCount, 5, fixtureName);
    assert.deepEqual(result.baseline.kindCounts, {
      cover: 1,
      metrics: 1,
      sources: 1,
      table: 1,
      thesis: 1
    }, fixtureName);
    assert.equal(result.baseline.sourceSlideCount, 1, fixtureName);
    assert.equal(result.baseline.sourceCount, 1, fixtureName);
    assert.equal(result.baseline.designVersion, "vc-engineer-notebook-8", fixtureName);
    assert.ok(result.baseline.planningMetadata.slideIds.every((slideId) => /^slide-[0-9a-f]{16}$/.test(slideId)));
    assert.match(result.baseline.planningMetadata.hash, /^[0-9a-f]{64}$/);
    assert.equal(result.baseline.planningMetadata.resolvedLayoutIds.length, 5, fixtureName);
    assert.equal(result.baseline.generation.durationMs, 125, fixtureName);
    assert.equal(result.baseline.visibleContentHash, expectedHashes[fixtureName], fixtureName);
    assert.equal(Object.isFrozen(result.baseline), true, fixtureName);
  }

  assert.ok(createPresentationPlanBaseline(fixtures.medicalMonthly).baseline.numericTokens.includes("42"));
  assert.ok(createPresentationPlanBaseline(fixtures.medicalWeekly).baseline.explicitCompanies.includes("Coultreon Biopharma"));
});

test("presentation baseline separates allowed design changes from forbidden fact drift", () => {
  const plan = createPresentationBaselineFixtures().medicalMonthly;
  const before = createPresentationPlanBaseline({
    ...plan,
    designPlaybookVersion: "vc-engineer-notebook-1"
  }).baseline;
  const after = createPresentationPlanBaseline(plan).baseline;
  const comparison = comparePresentationPlanBaselines(before, after);

  assert.equal(comparison.visibleContentUnchanged, true);
  assert.equal(comparison.slideCountUnchanged, true);
  assert.equal(comparison.sourcesUnchanged, true);
  assert.equal(comparison.numericTokensUnchanged, true);
  assert.equal(comparison.explicitCompaniesUnchanged, true);
  assert.equal(comparison.designVersionChanged, true);
});

test("presentation baseline ignores internal evidence metadata but detects visible company and number changes", () => {
  const plan = createPresentationBaselineFixtures().medicalMonthly;
  const before = createPresentationPlanBaseline(plan).baseline;
  const evidenceOnly = structuredClone(plan);
  evidenceOnly.slides[3].evidenceSnippets = ["更新后的内部证据，不应出现在 PPT 页面。"];
  const afterEvidence = createPresentationPlanBaseline(evidenceOnly).baseline;

  assert.equal(comparePresentationPlanBaselines(before, afterEvidence).visibleContentUnchanged, true);

  const metadataOnly = structuredClone(plan);
  metadataOnly.slides[1].layoutIntent = {
    family: "timeline",
    density: "normal",
    emphasis: "conclusion",
    groupId: "investment-view",
    continuation: false
  };
  metadataOnly.slides[1].visualGroupId = "investment-view";
  metadataOnly.slides[1].slideId = "slide-aaaaaaaaaaaaaaaa";
  const afterMetadata = createPresentationPlanBaseline(metadataOnly).baseline;
  assert.equal(comparePresentationPlanBaselines(before, afterMetadata).visibleContentUnchanged, true);
  assert.equal(comparePresentationPlanBaselines(before, afterMetadata).planningMetadataUnchanged, false);

  const factDrift = structuredClone(plan);
  factDrift.slides[3].rows[0] = ["另一家公司", "9亿元", "创新药"];
  const afterFactDrift = createPresentationPlanBaseline(factDrift).baseline;
  const comparison = comparePresentationPlanBaselines(before, afterFactDrift);

  assert.equal(comparison.visibleContentUnchanged, false);
  assert.equal(comparison.numericTokensUnchanged, false);
  assert.equal(comparison.explicitCompaniesUnchanged, false);
});

test("presentation baseline rejects malformed plans through Result", () => {
  const result = createPresentationPlanBaseline({ title: "缺少 slides" });

  assert.equal(result.ok, false);
  assert.match(result.error, /requires a plan with slides/);
});

test("four baseline plans render deterministically without database, network or model calls", async () => {
  const renderer = createEntryPresentationVcRenderer({ healthcareCoverImagePath: "" });

  for (const [fixtureName, plan] of Object.entries(createPresentationBaselineFixtures())) {
    const buffer = await renderer.render(plan);
    const inspection = inspectPptxBuffer(buffer, { expectedSlideCount: plan.slides.length });

    assert.equal(inspection.ok, true, fixtureName);
    assert.ok(buffer.includes(Buffer.from(plan.title)), fixtureName);
  }
});

test("four baseline plans pass pre-render and post-render presentation quality gates", async () => {
  const renderer = createEntryPresentationVcRenderer({ healthcareCoverImagePath: "" });
  const qualityGate = createPresentationQualityGateService({ now: () => 250 });

  for (const [fixtureName, plan] of Object.entries(createPresentationBaselineFixtures())) {
    const preflight = qualityGate.inspectPlan(plan, { attempt: 1 });
    assert.equal(preflight.ok, true, fixtureName);
    assert.equal(preflight.report.ok, true, fixtureName);

    const buffer = await renderer.render(plan);
    const inspection = inspectPptxBuffer(buffer, { expectedSlideCount: plan.slides.length });
    const postRender = await qualityGate.inspectRendered(plan, {
      buffer,
      inspection,
      renderer: "pptxgenjs",
      attempt: 1,
      startedAt: 125
    });

    assert.equal(postRender.ok, true, fixtureName);
    assert.equal(postRender.report.ok, true, fixtureName);
    assert.equal(postRender.report.metrics.slideCount, 5, fixtureName);
    assert.equal(postRender.report.metrics.generationDurationMs, 125, fixtureName);
  }
});
