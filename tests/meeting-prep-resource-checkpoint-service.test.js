"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  checkpointResourceBundle,
  restoreResourceBundle
} = require("../meeting-prep/meeting-prep-resource-checkpoint-service.js");

test("meeting prep resource checkpoint persists and restores a reusable bundle", async () => {
  const patches = [];
  const context = {
    checkpointData: {},
    checkpoint: async (patch) => patches.push(patch)
  };
  const bundle = { resources: [{ url: "https://example.com" }], queries: [] };

  await checkpointResourceBundle(context, bundle);

  assert.equal(patches[0].meetingPrep.stage, "resources-collected");
  assert.equal(patches[0].meetingPrep.version, 1);
  assert.equal(patches[0].meetingPrep.nextStep, "internal-knowledge-loaded");
  assert.equal(patches[0].meetingPrep.artifactsByStage["resources-collected"].resourceBundle, bundle);
  assert.equal(restoreResourceBundle(context.checkpointData), bundle);
  assert.equal(restoreResourceBundle({ meetingPrep: { resourceBundle: {} } }), null);
});
