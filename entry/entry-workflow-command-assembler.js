"use strict";

const { createEntryApprovalCommand } = require("./entry-approval-command.js");
const { createEntryRegenerationCommand } = require("./entry-regeneration-command.js");

function createEntryWorkflowCommands({
  approvalCommandDeps,
  regenerationCommandDeps,
  onApproveDraftInState = () => {},
  approvalCommandFactory = createEntryApprovalCommand,
  regenerationCommandFactory = createEntryRegenerationCommand
} = {}) {
  const approvalCommand = approvalCommandFactory(approvalCommandDeps);
  onApproveDraftInState(approvalCommand.approveDraftInState);
  const { regenerateEntryDraft } = regenerationCommandFactory({
    ...regenerationCommandDeps,
    approveDraft: approvalCommand.approveDraft
  });
  return {
    approveDraft: approvalCommand.approveDraft,
    approveDraftInState: approvalCommand.approveDraftInState,
    regenerateEntryDraft
  };
}

module.exports = {
  createEntryWorkflowCommands
};
