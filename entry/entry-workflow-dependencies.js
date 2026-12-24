"use strict";

const foundationDependencies = require("./entry-workflow-foundation-dependencies.js");
const approvalDependencies = require("./entry-workflow-approval-dependencies.js");
const actionDependencies = require("./entry-workflow-action-dependencies.js");
const regenerationDependencies = require("./entry-workflow-regeneration-dependencies.js");

const defaultEntryWorkflowDependencies = Object.freeze({
  wikiRepository: foundationDependencies.createWikiRepository,
  draftNormalizationService: foundationDependencies.createDraftNormalizationService,
  buildCanonicalCompanyIntro: foundationDependencies.buildCanonicalCompanyIntro,
  companyDraftQualityPolicy: foundationDependencies.createCompanyDraftQualityPolicy,
  entryContentNormalizer: foundationDependencies.createEntryContentNormalizer,
  mergePublishedCompanyAliases: foundationDependencies.mergePublishedCompanyAliases,
  companyEvidenceService: foundationDependencies.createCompanyEvidenceService,
  personCeoIngestService: foundationDependencies.createPersonCeoIngestService,
  enqueuePersonCeoEnrichmentJobs: foundationDependencies.enqueuePersonCeoEnrichmentJobs,
  wikiRepositoryV2: foundationDependencies.createWikiRepositoryV2,
  entryPostPublishHooks: foundationDependencies.createEntryPostPublishHooks,
  companyEvidenceSyncService: foundationDependencies.createEntryCompanyEvidenceSyncService,
  draftEvidenceGuard: foundationDependencies.draftHasNoEvidence,
  isStructuredCompanyIntro: foundationDependencies.isStructuredCompanyIntro,
  buildCompanyIntroFromDraftSections: foundationDependencies.buildCompanyIntroFromDraftSections,
  mergeDraftIntoExistingEntry: approvalDependencies.mergeDraftIntoExistingEntry,
  approvalContentPreparationService: approvalDependencies.createEntryApprovalContentPreparationService,
  publishedEntryBuilder: approvalDependencies.createEntryPublishedEntryBuilder,
  approvalQualityGateService: approvalDependencies.createEntryApprovalQualityGateService,
  approvalFinalizeService: approvalDependencies.createEntryApprovalFinalizeService,
  traceApprovalSectionState: approvalDependencies.traceApprovalSectionState,
  workflowSourceUtils: actionDependencies.createEntryWorkflowSourceUtils,
  workflowRepositoryCapabilities: actionDependencies.createEntryWorkflowRepositoryCapabilities,
  autoFixDraftService: actionDependencies.createEntryAutoFixDraftService,
  autoFixDraftStateAdapter: actionDependencies.createEntryAutoFixDraftStateAdapter,
  sourceRefActionService: actionDependencies.createEntrySourceRefActionService,
  sourceRefStateAdapter: actionDependencies.createEntrySourceRefStateAdapter,
  deleteActionService: actionDependencies.createEntryDeleteActionService,
  deleteStateAdapter: actionDependencies.createEntryDeleteStateAdapter,
  rejectDraftActionService: actionDependencies.createEntryRejectDraftActionService,
  rejectDraftStateAdapter: actionDependencies.createEntryRejectDraftStateAdapter,
  workflowActionStateAdapters: actionDependencies.createEntryWorkflowActionStateAdapters,
  draftApprovalRepositoryService: regenerationDependencies.createEntryDraftApprovalRepositoryService,
  companySummaryGuard: regenerationDependencies.createEntryCompanySummaryGuard,
  companyIntroRestoreService: regenerationDependencies.createEntryCompanyIntroRestoreService,
  fieldSupplementService: regenerationDependencies.createEntryFieldSupplementService,
  regenerationEvidenceService: regenerationDependencies.createEntryRegenerationEvidenceService,
  regenerationDraftBuilder: regenerationDependencies.createEntryRegenerationDraftBuilder,
  regenerationDraftQueueService: regenerationDependencies.createEntryRegenerationDraftQueueService,
  regenerationAutoApprovalService: regenerationDependencies.createEntryRegenerationAutoApprovalService,
  regenerationCompareService: regenerationDependencies.createEntryRegenerationCompareService,
  regenerationMaterialBuilder: regenerationDependencies.createEntryRegenerationMaterialBuilder,
  buildCurrentEntrySource: regenerationDependencies.buildCurrentEntrySource,
  regenerationPersistenceService: regenerationDependencies.createEntryRegenerationPersistenceService,
  regenerationSourceRelevanceService: regenerationDependencies.createEntryRegenerationSourceRelevanceService
});

function resolveEntryWorkflowDependencies(overrides = {}) {
  return { ...defaultEntryWorkflowDependencies, ...(overrides || {}) };
}

module.exports = {
  defaultEntryWorkflowDependencies,
  foundationDependencies,
  regenerationDependencies,
  resolveEntryWorkflowDependencies
};
