"use strict";

const {
  createPresentationGenerationService
} = require("./presentation-generation-service.js");
const {
  createPresentationRendererGateway
} = require("./presentation-renderer-gateway.js");
const { inspectPptxBuffer } = require("./pptx-buffer-inspector.js");

function createPresentationModule({
  rendererGateway = null,
  primaryRenderer = null,
  fallbackRenderer = null,
  primaryName = "primary",
  fallbackName = "fallback",
  describeFallback,
  inspect = inspectPptxBuffer,
  qualityGate,
  describeQualityFailure,
  nowMs,
  minimumSlides,
  maximumRepairAttempts
} = {}) {
  if (!rendererGateway?.render && !fallbackRenderer?.render) {
    throw new TypeError("presentation renderer gateway or fallback renderer required");
  }
  if (!qualityGate?.inspectPlan || !qualityGate?.inspectRendered) {
    throw new TypeError("presentation quality gate required");
  }
  const renderer = rendererGateway || createPresentationRendererGateway({
    primary: primaryRenderer,
    fallback: fallbackRenderer,
    primaryName,
    fallbackName,
    ...(describeFallback ? { describeFallback } : {})
  });
  const generationService = createPresentationGenerationService({
    renderer,
    inspect,
    qualityGate,
    ...(describeQualityFailure ? { describeQualityFailure } : {}),
    ...(nowMs ? { nowMs } : {}),
    ...(minimumSlides !== undefined ? { minimumSlides } : {}),
    ...(maximumRepairAttempts !== undefined ? { maximumRepairAttempts } : {})
  });

  return Object.freeze({
    generatePresentation: generationService.generatePresentation
  });
}

module.exports = { createPresentationModule };
