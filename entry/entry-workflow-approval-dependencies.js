const { mergeDraftIntoExistingEntry } = require("./entry-approval-merge-service.js");
const { createEntryApprovalContentPreparationService } = require("./entry-approval-content-preparation-service.js");
const { createEntryPublishedEntryBuilder } = require("./entry-published-entry-builder.js");
const { createEntryApprovalQualityGateService } = require("./entry-approval-quality-gate-service.js");
const { createEntryApprovalFinalizeService } = require("./entry-approval-finalize-service.js");
const { traceApprovalSectionState } = require("./entry-approval-section-trace-service.js");

module.exports = {
  mergeDraftIntoExistingEntry,
  createEntryApprovalContentPreparationService,
  createEntryPublishedEntryBuilder,
  createEntryApprovalQualityGateService,
  createEntryApprovalFinalizeService,
  traceApprovalSectionState
};
