"use strict";

const { Result } = require("../shared/result.js");

function createPresentationQualityGateService({
  inspectGrounding,
  inspectGeometry,
  createReport,
  now = () => Date.now()
} = {}) {
  if (typeof inspectGrounding !== "function") {
    throw new TypeError("presentation grounding inspector required");
  }
  if (typeof inspectGeometry !== "function") {
    throw new TypeError("presentation geometry inspector required");
  }
  if (typeof createReport !== "function") {
    throw new TypeError("presentation quality report factory required");
  }

  function inspectPlan(plan, context = {}) {
    return createReport({
      plan,
      phase: "pre_render",
      renderer: context.renderer || "",
      attempt: context.attempt || 1
    });
  }

  async function inspectRendered(plan, {
    buffer,
    inspection,
    renderer = "",
    rendererWarning = "",
    attempt = 1,
    startedAt = null
  } = {}) {
    const inspectionContext = { renderer };
    const [grounding, geometry] = await Promise.all([
      safelyInspect(inspectGrounding, buffer, plan, inspectionContext),
      safelyInspect(inspectGeometry, buffer, plan, inspectionContext)
    ]);
    return createReport({
      plan,
      phase: "post_render",
      inspection,
      grounding,
      geometry,
      renderer,
      rendererWarning,
      attempt,
      generationDurationMs: startedAt === null ? null : Math.max(0, now() - startedAt)
    });
  }

  return { inspectPlan, inspectRendered };
}

async function safelyInspect(inspector, buffer, plan, context = {}) {
  try {
    return await inspector(buffer, plan, context);
  } catch (error) {
    return Result.fail(error);
  }
}

module.exports = { createPresentationQualityGateService };
