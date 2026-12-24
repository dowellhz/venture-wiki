const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowCommands } = require("../entry/entry-workflow-command-assembler.js");

test("entry workflow command assembler wires approval and regeneration commands", () => {
  const approvalDeps = { approval: true };
  const regenerationDeps = { regeneration: true };
  const assigned = [];

  const commands = createEntryWorkflowCommands({
    approvalCommandDeps: approvalDeps,
    regenerationCommandDeps: regenerationDeps,
    onApproveDraftInState: (handler) => assigned.push(handler),
    approvalCommandFactory: (deps) => ({
      approveDraft: () => ["approve", deps],
      approveDraftInState: () => ["approve-state", deps]
    }),
    regenerationCommandFactory: (deps) => ({
      regenerateEntryDraft: () => ["regenerate", deps]
    })
  });

  assert.equal(assigned[0], commands.approveDraftInState);
  assert.deepEqual(commands.approveDraft(), ["approve", approvalDeps]);
  assert.deepEqual(commands.approveDraftInState(), ["approve-state", approvalDeps]);
  const regenerationResult = commands.regenerateEntryDraft();
  assert.equal(regenerationResult[0], "regenerate");
  assert.equal(regenerationResult[1].regeneration, true);
  assert.equal(regenerationResult[1].approveDraft, commands.approveDraft);
});
