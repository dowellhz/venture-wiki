"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS,
  resolveEngineerNotebookIllustrationAssets
} = require("../report/pptx/presentation-engineer-notebook-assets.js");

test("Engineer Notebook illustration assets cover the low-density VC page roles", () => {
  assert.equal(Object.isFrozen(DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS), true);
  assert.match(DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS.genericVcCoverImagePath, /vc-cover\.png$/);
  assert.match(DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS.healthcareCoverImagePath, /healthcare-cover\.png$/);
  assert.match(DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS.sectionImagePath, /vc-section\.png$/);
  assert.match(DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS.sourcesImagePath, /vc-sources\.png$/);
  assert.match(DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS.thesisImagePath, /vc-thesis\.png$/);
});

test("Engineer Notebook illustration assets support renderer-level dependency overrides", () => {
  const assets = resolveEngineerNotebookIllustrationAssets({
    illustrationAssets: { sectionImagePath: "/fixtures/section.png" },
    thesisImagePath: ""
  });

  assert.equal(assets.sectionImagePath, "/fixtures/section.png");
  assert.equal(assets.thesisImagePath, "");
  assert.equal(Object.isFrozen(assets), true);
});
