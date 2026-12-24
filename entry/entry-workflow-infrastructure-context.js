"use strict";

const { createDeferredHandler } = require("./entry-workflow-deferred-handler.js");

function createEntryWorkflowInfrastructureContext({
  workflowDependencies,
  options
} = {}) {
  const {
    draftNormalizationService,
    buildCanonicalCompanyIntro: defaultBuildCanonicalCompanyIntro,
    entryContentNormalizer: entryContentNormalizerFactory,
    companyEvidenceService: companyEvidenceServiceFactory,
    wikiRepositoryV2: wikiRepositoryV2Factory,
    draftEvidenceGuard,
    workflowSourceUtils,
    workflowRepositoryCapabilities,
    workflowActionStateAdapters,
    autoFixDraftStateAdapter,
    sourceRefStateAdapter,
    deleteStateAdapter,
    rejectDraftStateAdapter
  } = workflowDependencies;
  const {
    readState,
    writeState,
    now,
    cleanText,
    cleanPublicPageText,
    minParsedTextLength,
    normalizeWikiText,
    normalizeCompanyIntroText,
    normalizeType,
    normalizeSections,
    syncCompanyIntroSection,
    syncCompanySectionsFromIntroData,
    buildCanonicalCompanyIntro,
    vectorStore,
    postgresWikiStore,
    wikiRepositoryV2,
    readClientState,
    draftHasNoEvidence: customDraftHasNoEvidence
  } = options;

  const companyEvidenceService = options.companyEvidenceService || companyEvidenceServiceFactory();
  const hasInjectedWorkflowRepository = Boolean(wikiRepositoryV2);
  const workflowRepository = wikiRepositoryV2 || (postgresWikiStore ? wikiRepositoryV2Factory({ postgresWikiStore }) : null);
  const hasNoEvidence = customDraftHasNoEvidence || ((draft, state) => draftEvidenceGuard(draft, state, minParsedTextLength));
  const draftNormalizer = draftNormalizationService({
    normalizeWikiText,
    normalizeCompanyIntroText,
    normalizeType,
    normalizeSections,
    syncCompanyIntroSection,
    buildCanonicalCompanyIntro: buildCanonicalCompanyIntro || defaultBuildCanonicalCompanyIntro
  });
  const entryContentNormalizer = entryContentNormalizerFactory({
    normalizeWikiText,
    normalizeCompanyIntroText,
    normalizeSections,
    syncCompanyIntroSection,
    syncCompanySectionsFromIntroData
  });
  const legacyActionStateAdapters = options.allowLocalStateFallback === false
    ? createDisabledActionStateAdapters()
    : workflowActionStateAdapters({
        readState,
        writeState,
        now,
        vectorStore,
        sourceRefStateAdapter,
        autoFixDraftStateAdapter,
        deleteStateAdapter,
        rejectDraftStateAdapter
      });
  const sourceHelpers = workflowSourceUtils({ cleanText, cleanPublicPageText, minParsedTextLength });
  const capabilities = workflowRepositoryCapabilities({
    hasInjectedWorkflowRepository,
    workflowRepository,
    postgresWikiStore,
    readClientState
  });

  return {
    companyEvidenceService,
    workflowRepository,
    hasNoEvidence,
    draftNormalizer,
    entryContentNormalizer,
    legacyActionStateAdapters,
    sourceHelpers,
    capabilities,
    approveDraftInStateHandler: createDeferredHandler("approveDraftInState")
  };
}

function createDisabledActionStateAdapters() {
  return {
    stateWriter: null,
    sourceRef: null,
    autoFixDraft: null,
    deleteEntry: null,
    rejectDraft: null
  };
}

module.exports = {
  createEntryWorkflowInfrastructureContext
};
