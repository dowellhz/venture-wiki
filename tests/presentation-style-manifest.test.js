"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  DEFAULT_PRESENTATION_STYLE_MANIFEST,
  createPresentationStyleManifest,
  validatePresentationStyleManifest
} = require("../report/pptx/presentation-style-manifest.js");
const {
  finalizePresentationPlan
} = require("../report/pptx/presentation-plan-finalizer.js");

test("presentation style manifest is deterministic, immutable and reusable", () => {
  const first = createPresentationStyleManifest();
  const second = createPresentationStyleManifest();

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.equal(first.manifest.fingerprint, second.manifest.fingerprint);
  assert.equal(first.manifest.fingerprint, DEFAULT_PRESENTATION_STYLE_MANIFEST.fingerprint);
  assert.equal(Object.isFrozen(first.manifest), true);
  assert.equal(Object.isFrozen(first.manifest.layouts), true);
  assert.ok(first.manifest.layouts.some((layout) => layout.id === "bullets-list"));
  assert.equal(validatePresentationStyleManifest(first.manifest).ok, true);
});

test("finalized VC plans carry the manifest while generic plans stay renderer-neutral", () => {
  const slides = [
    { kind: "cover", title: "Style manifest" },
    { kind: "bullets", title: "结论", bullets: ["事实一", "事实二"] }
  ];
  const context = { entry: { id: "manifest", contentHash: "revision" } };
  const vcPlan = finalizePresentationPlan({ profile: "vc-light", slides }, context);
  const genericPlan = finalizePresentationPlan({ slides }, context);

  assert.equal(vcPlan.styleManifest.fingerprint, DEFAULT_PRESENTATION_STYLE_MANIFEST.fingerprint);
  assert.equal(genericPlan.styleManifest, undefined);
});

test("presentation style manifest rejects stale or tampered design metadata", () => {
  const tampered = structuredClone(DEFAULT_PRESENTATION_STYLE_MANIFEST);
  tampered.theme.fonts.body = "Arial";
  const stale = createPresentationStyleManifest({ designVersion: "old-design" });

  assert.equal(validatePresentationStyleManifest(tampered).ok, false);
  assert.match(validatePresentationStyleManifest(tampered).error, /指纹/);
  assert.equal(stale.ok, true);
  assert.equal(validatePresentationStyleManifest(stale.manifest).ok, false);
  assert.match(validatePresentationStyleManifest(stale.manifest).error, /设计版本/);
});
