"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  PRESENTATION_GENERATION_REQUEST_VERSION,
  normalizePresentationGenerationRequest
} = require("../presentation/index.js");

test("presentation request derives a stable versioned identity independent of object key order", () => {
  const left = normalizePresentationGenerationRequest({
    plan: { title: "稳定请求", slides: [{ title: "封面" }, { title: "结论" }] },
    modelRevision: "deepseek:model-a",
    promptVersion: "prompt-1"
  });
  const right = normalizePresentationGenerationRequest({
    promptVersion: "prompt-1",
    modelRevision: "deepseek:model-a",
    plan: { slides: [{ title: "封面" }, { title: "结论" }], title: "稳定请求" }
  });

  assert.equal(left.ok, true);
  assert.equal(left.request.requestVersion, PRESENTATION_GENERATION_REQUEST_VERSION);
  assert.equal(left.request.inputRevision, right.request.inputRevision);
  assert.equal(left.request.checkpointKey, right.request.checkpointKey);
  assert.match(left.request.requestId, /^presentation_[0-9a-f]{24}$/);
});

test("presentation request invalidates its checkpoint identity on model or prompt changes", () => {
  const plan = { slides: [{ title: "封面" }, { title: "结论" }] };
  const modelA = normalizePresentationGenerationRequest({
    plan,
    modelRevision: "model-a",
    promptVersion: "prompt-1"
  });
  const modelB = normalizePresentationGenerationRequest({
    plan,
    modelRevision: "model-b",
    promptVersion: "prompt-1"
  });
  const promptB = normalizePresentationGenerationRequest({
    plan,
    modelRevision: "model-a",
    promptVersion: "prompt-2"
  });

  assert.notEqual(modelA.request.checkpointKey, modelB.request.checkpointKey);
  assert.notEqual(modelA.request.checkpointKey, promptB.request.checkpointKey);
});

test("presentation request preserves explicit workflow revisions and rejects incomplete plans", () => {
  const explicit = normalizePresentationGenerationRequest({
    requestId: "job-1",
    checkpointKey: "entry-1:revision-1:design-1",
    inputRevision: "revision-1",
    designVersion: "design-1",
    modelRevision: "model-1",
    promptVersion: "prompt-1",
    plan: { slides: [{ title: "封面" }, { title: "结论" }] }
  });
  const invalid = normalizePresentationGenerationRequest({ plan: { slides: [{ title: "封面" }] } });

  assert.equal(explicit.ok, true);
  assert.equal(explicit.request.checkpointKey, "entry-1:revision-1:design-1");
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 422);
});
