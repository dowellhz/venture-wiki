const { createEntryWorkflowSourceUtils } = require("./entry-workflow-source-utils.js");
const { createEntryWorkflowRepositoryCapabilities } = require("./entry-workflow-repository-capabilities.js");
const { createEntryAutoFixDraftService } = require("./entry-auto-fix-draft-service.js");
const { createEntrySourceRefActionService } = require("./entry-source-ref-action-service.js");
const { createEntryDeleteActionService } = require("./entry-delete-action-service.js");
const { createEntryRejectDraftActionService } = require("./entry-reject-draft-action-service.js");
const { createEntrySourceRefStateAdapter } = require("../storage/local/entry-source-ref-state-adapter.js");
const { createEntryDeleteStateAdapter } = require("../storage/local/entry-delete-state-adapter.js");
const { createEntryRejectDraftStateAdapter } = require("../storage/local/entry-reject-draft-state-adapter.js");
const { createEntryAutoFixDraftStateAdapter } = require("../storage/local/entry-auto-fix-draft-state-adapter.js");
const { createEntryWorkflowActionStateAdapters } = require("../storage/local/entry-workflow-action-state-adapters.js");

module.exports = {
  createEntryWorkflowSourceUtils,
  createEntryWorkflowRepositoryCapabilities,
  createEntryAutoFixDraftService,
  createEntrySourceRefActionService,
  createEntryDeleteActionService,
  createEntryRejectDraftActionService,
  createEntrySourceRefStateAdapter,
  createEntryDeleteStateAdapter,
  createEntryRejectDraftStateAdapter,
  createEntryAutoFixDraftStateAdapter,
  createEntryWorkflowActionStateAdapters
};
