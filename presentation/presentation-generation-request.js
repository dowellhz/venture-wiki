"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");

const PRESENTATION_GENERATION_REQUEST_VERSION = 1;

function normalizePresentationGenerationRequest(input = {}, { minimumSlides = 2 } = {}) {
  if (!input?.plan || !Array.isArray(input.plan.slides)) {
    return Result.fail("PPT 页面规划缺失", { status: 400 });
  }
  if (input.plan.slides.length < minimumSlides) {
    return Result.fail("PPT 页面规划不完整", { status: 422, plan: input.plan });
  }
  const inputRevision = normalizedValue(input.inputRevision) || stableHash(input.plan);
  const designVersion = normalizedValue(input.designVersion)
    || normalizedValue(input.plan.designVersion)
    || normalizedValue(input.plan.styleManifest?.fingerprint)
    || `schema-${input.plan.schemaVersion || "unknown"}`;
  const modelRevision = normalizedValue(input.modelRevision) || "unconfigured";
  const promptVersion = normalizedValue(input.promptVersion) || "unconfigured";
  const requestId = normalizedValue(input.requestId)
    || `presentation_${stableHash({ inputRevision, designVersion, modelRevision, promptVersion }).slice(0, 24)}`;
  const checkpointKey = normalizedValue(input.checkpointKey)
    || stableHash({ requestId, inputRevision, designVersion, modelRevision, promptVersion });
  return Result.ok({
    request: {
      ...input,
      requestVersion: PRESENTATION_GENERATION_REQUEST_VERSION,
      requestId,
      inputRevision,
      designVersion,
      modelRevision,
      promptVersion,
      checkpointKey
    }
  });
}

function stableHash(value) {
  return createHash("sha256").update(stableSerialize(value)).digest("hex");
}

function stableSerialize(value) {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (!value || typeof value !== "object") return JSON.stringify(value ?? null);
  return `{${Object.keys(value).sort().map((key) => (
    `${JSON.stringify(key)}:${stableSerialize(value[key])}`
  )).join(",")}}`;
}

function normalizedValue(value) {
  return String(value || "").trim();
}

module.exports = {
  PRESENTATION_GENERATION_REQUEST_VERSION,
  normalizePresentationGenerationRequest
};
