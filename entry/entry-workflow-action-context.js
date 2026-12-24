"use strict";

const { createEntryWorkflowActions } = require("./entry-workflow-action-wiring.js");

function createEntryWorkflowActionContext({
  workflowDependencies,
  infrastructure,
  options
} = {}) {
  const {
    isStructuredCompanyIntro,
    buildCompanyIntroFromDraftSections,
    companyDraftQualityPolicy,
    autoFixDraftService,
    sourceRefActionService,
    deleteActionService,
    rejectDraftActionService
  } = workflowDependencies;
  const {
    workflowRepository,
    draftNormalizer,
    legacyActionStateAdapters,
    sourceHelpers,
    capabilities
  } = infrastructure;
  const {
    cleanPublicPageText,
    minParsedTextLength,
    cleanText,
    isUsableSourcePage,
    normalizeWikiText,
    normalizeType,
    normalizeCompanyIntroText,
    ensureDetailedCompanyIntro,
    normalizeSections,
    syncCompanyIntroSection,
    now,
    appendAuditEvent,
    vectorStore,
    postgresWikiStore,
    financingRadarRepository,
    companyQualityPolicy,
    eventBus
  } = options;

  return createEntryWorkflowActions({
    autoFixDraftService,
    sourceRefActionService,
    deleteActionService,
    rejectDraftActionService,
    autoFixDeps: {
      cleanDraftSources: sourceHelpers.cleanDraftSources,
      cleanPublicPageText,
      minParsedTextLength,
      cleanText,
      isUsableSourcePage,
      normalizeWikiText,
      normalizeType,
      normalizeCompanyIntroText,
      ensureDetailedCompanyIntro,
      normalizeSections,
      syncCompanyIntroSection,
      draftNormalizer,
      now,
      appendAuditEvent,
      isStructuredCompanyIntro,
      buildCompanyIntroFromDraftSections,
      companyQualityPolicy: companyQualityPolicy || companyDraftQualityPolicy(),
      canUseAutoFixDraftRepository: capabilities.canUseAutoFixDraftRepository,
      workflowRepository,
      readWorkflowResponseState: capabilities.readWorkflowResponseState,
      legacyStateAdapter: legacyActionStateAdapters.autoFixDraft
    },
    sourceRefDeps: {
      canUseSourceRefRepository: capabilities.canUseSourceRefRepository,
      now,
      vectorStore,
      appendAuditEvent,
      postgresWikiStore,
      readWorkflowResponseState: capabilities.readWorkflowResponseState,
      eventBus,
      legacyStateAdapter: legacyActionStateAdapters.sourceRef
    },
    deleteDeps: {
      canUseEntryDeleteRepository: capabilities.canUseEntryDeleteRepository,
      now,
      vectorStore,
      appendAuditEvent,
      workflowRepository,
      financingRadarRepository,
      readWorkflowResponseState: capabilities.readWorkflowResponseState,
      eventBus,
      legacyStateAdapter: legacyActionStateAdapters.deleteEntry
    },
    rejectDeps: {
      canUseDraftRejectRepository: capabilities.canUseDraftRejectRepository,
      now,
      appendAuditEvent,
      workflowRepository,
      readWorkflowResponseState: capabilities.readWorkflowResponseState,
      legacyStateAdapter: legacyActionStateAdapters.rejectDraft
    }
  });
}

module.exports = {
  createEntryWorkflowActionContext
};
