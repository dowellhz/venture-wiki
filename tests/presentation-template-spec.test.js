"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createPresentationTemplateSpec
} = require("../report/pptx/presentation-template-spec.js");
const {
  ENGINEER_NOTEBOOK_TEMPLATE_SPEC
} = require("../report/pptx/presentation-engineer-notebook-template.js");
const {
  createPresentationLayoutRegistry
} = require("../report/pptx/presentation-layout-registry.js");

test("Engineer Notebook template provides one tested fallback for every slide kind", () => {
  const registryResult = createPresentationLayoutRegistry({ templates: [ENGINEER_NOTEBOOK_TEMPLATE_SPEC] });

  assert.equal(registryResult.ok, true);
  for (const kind of ["cover", "section", "thesis", "metrics", "chart", "table", "deal", "bullets", "sources"]) {
    assert.ok(registryResult.registry.getFallback({ templateId: ENGINEER_NOTEBOOK_TEMPLATE_SPEC.id, kind }), kind);
  }
  assert.equal(ENGINEER_NOTEBOOK_TEMPLATE_SPEC.inspiration.includes("Dokie"), true);
  assert.equal(Object.isFrozen(ENGINEER_NOTEBOOK_TEMPLATE_SPEC), true);
});

test("presentation template rejects incompatible families and incomplete fallback coverage", () => {
  const incompatible = createPresentationTemplateSpec({
    id: "invalid-template",
    version: "1",
    themeId: "engineer-notebook",
    layouts: [{
      id: "bad-cover",
      family: "matrix",
      kinds: ["cover"],
      visualSkeleton: "bad-cover",
      fallback: true
    }]
  });
  const incomplete = createPresentationTemplateSpec({
    id: "incomplete-template",
    version: "1",
    themeId: "engineer-notebook",
    layouts: [{
      id: "cover-only",
      family: "split",
      kinds: ["cover"],
      visualSkeleton: "cover-only",
      fallback: true
    }]
  });

  assert.equal(incompatible.ok, false);
  assert.match(incompatible.error, /incompatible/);
  assert.equal(incomplete.ok, false);
  assert.match(incomplete.error, /missing fallback layouts/);
});
