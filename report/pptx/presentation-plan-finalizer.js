"use strict";

const { Result } = require("../../shared/result.js");
const {
  normalizePresentationPlanMetadata
} = require("./presentation-slide-plan-metadata.js");
const {
  normalizePresentationLayouts
} = require("./presentation-layout-orchestrator.js");
const {
  DEFAULT_PRESENTATION_STYLE_MANIFEST
} = require("./presentation-style-manifest.js");
const {
  buildPresentationPlanBatches
} = require("./presentation-plan-batch-service.js");

function normalizeFinalPresentationPlan(plan = {}, context = {}) {
  const metadata = normalizePresentationPlanMetadata(plan, context);
  if (!metadata.ok) return metadata;
  const layouts = normalizePresentationLayouts(metadata.plan, context);
  if (!layouts.ok) return layouts;
  const finalizedPlan = layouts.plan.profile === "vc-light"
    ? {
      ...layouts.plan,
      styleManifest: context.styleManifest || DEFAULT_PRESENTATION_STYLE_MANIFEST
    }
    : layouts.plan;
  const batched = buildPresentationPlanBatches(finalizedPlan, {
    batchSize: context.planningBatchSize
  });
  if (!batched.ok) return batched;
  return Result.ok({
    plan: { ...finalizedPlan, planningBatches: batched.batches },
    warnings: [...(metadata.warnings || []), ...(layouts.warnings || [])]
  });
}

function finalizePresentationPlan(plan = {}, context = {}) {
  const result = normalizeFinalPresentationPlan(plan, context);
  if (!result.ok) throw new Error(result.error);
  return result.plan;
}

module.exports = {
  finalizePresentationPlan,
  normalizeFinalPresentationPlan
};
