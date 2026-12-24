"use strict";

const path = require("node:path");

const assetDirectory = path.join(__dirname, "assets");

const DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS = Object.freeze({
  genericVcCoverImagePath: path.join(assetDirectory, "engineer-notebook-vc-cover.png"),
  healthcareCoverImagePath: path.join(assetDirectory, "engineer-notebook-healthcare-cover.png"),
  sectionImagePath: path.join(assetDirectory, "engineer-notebook-vc-section.png"),
  sourcesImagePath: path.join(assetDirectory, "engineer-notebook-vc-sources.png"),
  thesisImagePath: path.join(assetDirectory, "engineer-notebook-vc-thesis.png")
});

function resolveEngineerNotebookIllustrationAssets(options = {}) {
  const assets = {
    ...DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS,
    ...(options.illustrationAssets || {})
  };
  for (const key of Object.keys(DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS)) {
    if (Object.hasOwn(options, key)) assets[key] = options[key];
  }
  return Object.freeze(assets);
}

module.exports = {
  DEFAULT_ENGINEER_NOTEBOOK_ILLUSTRATION_ASSETS,
  resolveEngineerNotebookIllustrationAssets
};
