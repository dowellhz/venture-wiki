"use strict";

const { createEntryWorkflowPostPublishHooks } = require("./entry-workflow-post-publish-wiring.js");
const {
  createCompanyProfileV2RuntimeOptions
} = require("../shared-company/company-profile-mode-service.js");
const {
  createEntryPublishedCompanyQualityService
} = require("./entry-published-company-quality-service.js");
const {
  createCompanyDirectoryPublicationClassificationService
} = require("../company/entry-integration-public.js");
const {
  createEntryWriteIntegrityService
} = require("./entry-write-integrity-service.js");

function createEntryWorkflowApprovalContext({
  workflowDependencies,
  infrastructure,
  actions,
  approvalContentHelpers,
  options
} = {}) {
  const {
    wikiRepository,
    mergePublishedCompanyAliases,
    personCeoIngestService,
    enqueuePersonCeoEnrichmentJobs,
    entryPostPublishHooks,
    mergeDraftIntoExistingEntry,
    approvalContentPreparationService,
    publishedEntryBuilder,
    approvalQualityGateService,
    approvalFinalizeService,
    companyDraftQualityPolicy,
    companyEvidenceSyncService,
    traceApprovalSectionState,
    draftApprovalRepositoryService
  } = workflowDependencies;
  const {
    workflowRepository,
    hasNoEvidence,
    draftNormalizer,
    entryContentNormalizer,
    companyEvidenceService,
    legacyActionStateAdapters,
    capabilities,
    approveDraftInStateHandler
  } = infrastructure;
  const {
    readState,
    appendAuditEvent,
    modelAnalysisService,
    minParsedTextLength,
    id,
    now,
    normalizeWikiText,
    normalizeCompanyIntroText,
    normalizeSections,
    citationEvidenceService,
    enqueuePersistedJob,
    companyProfileRemediationConfig,
    companyProfileV2Config,
    eventBus,
    postgresWikiStore,
    reviewCompanyFunding,
    companyQualityPolicy,
    evaluateProspectusPublication,
    prepareProspectusApprovalContent,
    getDraftPublicationFreshnessConfig
  } = options;
  const {
    sanitizePublishedCompanySummary,
    looksLikeCompanyIntroTemplateDump,
    firstUsefulSentence,
    restoreMergedCompanyIntro,
    sanitizePublishedCompanyIntroAfterRegeneration
  } = approvalContentHelpers;
  const companyProfileV2Options = createCompanyProfileV2RuntimeOptions({
    config: companyProfileV2Config,
    appendAuditEvent,
    library: "company"
  });
  const { synchronizePublishedCompanyEvidence } = companyEvidenceSyncService({
    companyEvidenceService,
    citationEvidenceService,
    companyProfileV2Options
  });

  const { prepareApprovalContent } = approvalContentPreparationService({
    draftNormalizer,
    entryContentNormalizer,
    normalizeSections,
    normalizeCompanyIntroText,
    normalizeWikiText,
    sanitizePublishedCompanySummary,
    looksLikeCompanyIntroTemplateDump,
    firstUsefulSentence,
    appendAuditEvent,
    reviewCompanyFunding,
    prepareProspectusApprovalContent,
    companyProfileV2Options
  });
  const { evaluateApprovalQualityGate } = approvalQualityGateService({
    minParsedTextLength,
    companyQualityPolicy: companyQualityPolicy || companyDraftQualityPolicy(),
    evaluateProspectusPublication,
    appendAuditEvent,
    stateWriter: legacyActionStateAdapters.stateWriter
  });
  const { finalizeMergedCompanyPublication } = createEntryPublishedCompanyQualityService();
  const hasCitationWriteGate = Boolean(
    citationEvidenceService?.verifyEntryCitations
    && citationEvidenceService?.buildEntryCitations
  );
  const writeIntegrityService = hasCitationWriteGate
    ? createEntryWriteIntegrityService({ citationEvidenceService, appendAuditEvent, now })
    : null;
  const { buildPublishedEntryFromDraft } = publishedEntryBuilder({
    id,
    now,
    citationEvidenceService,
    companyEvidenceService,
    companyProfileV2Options
  });
  const postPublishHooks = createEntryWorkflowPostPublishHooks({
    enqueueClassificationJob: postgresWikiStore?.enqueueClassificationJob,
    entryPostPublishHooks,
    personCeoIngestService,
    modelAnalysisService,
    appendAuditEvent,
    enqueuePersonCeoEnrichmentJobs,
    enqueuePersistedJob,
    companyProfileRemediationConfig,
    readEntry: entryId => postgresWikiStore.readEntryById(entryId),
    eventBus,
    now,
    id
  });
  const canQueueCompanyDirectoryClassification = Boolean(
    postgresWikiStore?.readEntryById
    && postgresWikiStore?.readCompanyDirectoryTaxonomy
    && postPublishHooks.enqueueCompanyDirectoryClassificationRetry
  );
  const publicationClassificationService = createCompanyDirectoryPublicationClassificationService({
    readEntry: canQueueCompanyDirectoryClassification
      ? (entryId) => postgresWikiStore.readEntryById(entryId)
      : null,
    readTaxonomy: canQueueCompanyDirectoryClassification
      ? () => postgresWikiStore.readCompanyDirectoryTaxonomy()
      : null,
    enqueueClassificationRetry: postPublishHooks.enqueueCompanyDirectoryClassificationRetry,
    appendAuditEvent
  });
  const refreshCommittedCompanyDirectoryClassification =
    publicationClassificationService.isAvailable()
      ? publicationClassificationService.refreshCommittedEntry
      : null;
  const { finalizeApprovedDraft } = approvalFinalizeService({
    postPublishHooks,
    sanitizePublishedCompanyIntroAfterRegeneration,
    synchronizePublishedCompanyEvidence,
    appendAuditEvent,
    eventBus,
    stateWriter: legacyActionStateAdapters.stateWriter
  });
  const { approveDraftWithRepository } = draftApprovalRepositoryService({
    runRadarDraftApproval: options.runRadarDraftApproval,
    workflowRepository,
    readWorkflowResponseState: capabilities.readWorkflowResponseState,
    appendAuditEvent,
    approveDraftInState: approveDraftInStateHandler.call,
    refreshCommittedCompanyDirectoryClassification,
    now
  });

  return {
    runPublicationEffects: postPublishHooks.runPublicationEffects,
    refreshCommittedCompanyDirectoryClassification,
    approvalCommandDeps: {
      canUseDraftApprovalRepository: capabilities.canUseDraftApprovalRepository,
      allowLocalStateFallback: options.allowLocalStateFallback !== false,
      approveDraftWithRepository,
      appendAuditEvent,
      readState,
      wikiRepository,
      hasNoEvidence,
      applyAutoFixDraftRecords: actions.applyAutoFixDraftRecords,
      appendAutoFixAudit: actions.appendAutoFixAudit,
      getDraftPublicationFreshnessConfig,
      now,
      pipeline: {
        prepareApprovalContent,
        evaluateApprovalQualityGate,
        finalizeMergedCompanyPublication,
        evaluateEntryWriteIntegrity: writeIntegrityService?.evaluateEntryWriteIntegrity,
        writeApprovalState: legacyActionStateAdapters.stateWriter?.write,
        mergeDraftIntoExistingEntry,
        buildPublishedEntryFromDraft,
        restoreMergedCompanyIntro,
        traceApprovalSectionState,
        finalizeApprovedDraft,
        normalizeSections,
        normalizeCompanyIntroText,
        normalizeWikiText,
        citationEvidenceService,
        companyEvidenceService,
        mergePublishedCompanyAliases,
        appendAuditEvent,
        companyProfileV2Options,
        now
      }
    }
  };
}

module.exports = {
  createEntryWorkflowApprovalContext
};
