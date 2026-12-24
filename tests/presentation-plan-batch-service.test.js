"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  finalizePresentationPlan
} = require("../report/pptx/presentation-plan-finalizer.js");
const {
  buildPresentationPlanBatches,
  validatePresentationPlanBatches
} = require("../report/pptx/presentation-plan-batch-service.js");

test("presentation planning batches cover stable slide identities in order", () => {
  const plan = samplePlan(9, 3);

  assert.equal(plan.planningBatches.length, 3);
  assert.deepEqual(
    plan.planningBatches.flatMap((batch) => batch.slideIds),
    plan.slides.map((slide) => slide.slideId)
  );
  assert.deepEqual(plan.planningBatches.map((batch) => batch.batchIndex), [1, 2, 3]);
  assert.ok(plan.planningBatches.every((batch) => batch.batchCount === 3));
  assert.ok(plan.planningBatches.every((batch) => batch.slideIds.length <= 3));
  assert.equal(validatePresentationPlanBatches(plan).ok, true);
});

test("presentation planning batches are deterministic and bound to the style manifest", () => {
  const first = samplePlan(5, 4);
  const second = samplePlan(5, 4);

  assert.deepEqual(
    first.planningBatches.map((batch) => batch.batchId),
    second.planningBatches.map((batch) => batch.batchId)
  );
  assert.ok(first.planningBatches.every((batch) => (
    batch.styleFingerprint === first.styleManifest.fingerprint
  )));

  const tampered = structuredClone(first);
  tampered.planningBatches[0].slideIds.reverse();
  assert.equal(validatePresentationPlanBatches(tampered).ok, false);
});

test("presentation planning batches reject missing and duplicate slide identities", () => {
  const missing = buildPresentationPlanBatches({ slides: [{ title: "missing" }] });
  const duplicate = buildPresentationPlanBatches({
    slides: [
      { slideId: "slide-1234567890abcdef" },
      { slideId: "slide-1234567890abcdef" }
    ]
  });

  assert.equal(missing.ok, false);
  assert.equal(duplicate.ok, false);
});

function samplePlan(slideCount, planningBatchSize) {
  const contentCount = Math.max(0, slideCount - 2);
  return finalizePresentationPlan({
    profile: "vc-light",
    slides: [
      { kind: "cover", title: "批量规划" },
      ...Array.from({ length: contentCount }, (_value, index) => ({
        kind: "bullets",
        title: `判断 ${index + 1}`,
        bullets: [`证据 ${index + 1}`, `反证 ${index + 1}`]
      })),
      { kind: "sources", title: "来源与口径", sources: [{ title: "测试来源" }] }
    ]
  }, {
    entry: { id: "batch-plan", contentHash: "revision-1" },
    planningBatchSize
  });
}
