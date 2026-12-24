const assert = require("node:assert/strict");
const test = require("node:test");

const {
  defaultEntryWorkflowDependencies,
  foundationDependencies,
  regenerationDependencies,
  resolveEntryWorkflowDependencies
} = require("../entry/entry-workflow-dependencies.js");

test("entry workflow dependencies expose default service factories", () => {
  assert.equal(typeof defaultEntryWorkflowDependencies.wikiRepository, "function");
  assert.equal(typeof defaultEntryWorkflowDependencies.approvalContentPreparationService, "function");
  assert.equal(typeof defaultEntryWorkflowDependencies.regenerationDraftBuilder, "function");
  assert.equal(defaultEntryWorkflowDependencies.buildCurrentEntrySource, regenerationDependencies.buildCurrentEntrySource);
  assert.equal(defaultEntryWorkflowDependencies.draftEvidenceGuard, foundationDependencies.draftHasNoEvidence);
});

test("entry workflow dependency resolver applies scoped overrides", () => {
  const customFactory = () => ({ custom: true });
  const resolved = resolveEntryWorkflowDependencies({ wikiRepository: customFactory });

  assert.equal(resolved.wikiRepository, customFactory);
  assert.equal(resolved.regenerationDraftBuilder, defaultEntryWorkflowDependencies.regenerationDraftBuilder);
});
