"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowRegenerationContext } = require("../entry/entry-workflow-regeneration-context.js");

test("entry workflow regeneration context wires approval helpers and command deps", () => {
  const calls = [];
  const sourceHelpers = {
    normalizeRegenerateSource: () => "source",
    summarizeSourceText: () => "summary",
    hasPendingUploadedFile: () => false,
    firstSourceUrl: () => "",
    detectCompanyMismatch: () => false
  };
  const workflowDependencies = createWorkflowDependencies(calls);
  const approveDraftInState = () => "approve";
  const traceApprovalSectionState = () => "trace";

  const context = createEntryWorkflowRegenerationContext({
    workflowDependencies,
    workflowRepository: { repo: true },
    legacyActionStateAdapters: { stateWriter: () => "state" },
    readWorkflowResponseState: () => "response",
    canUseRegenerationRepository: true,
    sourceHelpers,
    draftNormalizer: { normalizeDraft: true },
    companyEvidenceService: { evidence: true },
    approveDraftInState,
    traceApprovalSectionState,
    options: {
      readState: () => "read",
      writeState: () => "write",
      appendAuditEvent: () => "audit",
      modelAnalysisService: { model: true },
      minParsedTextLength: 20,
      id: () => "id1",
      now: () => "2026-07-08T00:00:00.000Z",
      cleanText: (value) => value,
      isUsableSourcePage: () => true,
      normalizeWikiText: (value) => value,
      normalizeCompanyIntroText: (value) => value,
      ensureDetailedCompanyIntro: (value) => value,
      selectSectionsForAnalysis: () => [],
      syncCompanyIntroSection: () => {},
      normalizeSections: (value) => value,
      documentExtractionService: { extract: true },
      materialArchive: { archive: true },
      materialVectorIndexer: { indexer: true },
      qaService: { qa: true },
      crawlerService: { crawl: true },
      postgresWikiStore: { store: true },
      enqueuePersistedJob: () => {},
      eventBus: { publish: () => {} }
    }
  });

  assert.equal(context.approvalContentHelpers.sanitizePublishedCompanySummary("x"), "summary:x");
  assert.equal(context.approvalContentHelpers.restoreMergedCompanyIntro("x"), "intro:x");
  assert.equal(context.regenerationCommandDeps.wikiRepository, workflowDependencies.wikiRepository);
  assert.equal(context.regenerationCommandDeps.normalizeRegenerateSource, sourceHelpers.normalizeRegenerateSource);
  assert.equal(context.regenerationCommandDeps.approveDraftInState, undefined);
  assert.equal(context.regenerationCommandDeps.traceApprovalSectionState, traceApprovalSectionState);
  assert.equal(context.regenerationCommandDeps.maybeAutoApproveRegenerationDraft(), "auto");
  assert.equal(context.regenerationCommandDeps.readRegenerationState(), "read-regeneration");
  assert.equal(context.regenerationCommandDeps.persistRegenerationState(), "persist-regeneration");
  assert.ok(calls.includes("companySummaryGuard"));
  assert.ok(calls.includes("companyEvidenceSyncService"));
  assert.ok(calls.includes("regenerationPersistenceService"));
});

function createWorkflowDependencies(calls) {
  return {
    wikiRepository: { wiki: true },
    companySummaryGuard: () => {
      calls.push("companySummaryGuard");
      return {
        buildSafeRegenerationSummary: () => "safe-summary",
        looksLikeCompanyIntroTemplateDump: () => false,
        buildSafeCompanySummarySection: () => "safe-section",
        looksLikeCompanyOneLineIntro: () => false,
        firstUsefulSentence: () => "first",
        firstUsefulCompanyIntroSentence: () => "first-intro",
        sanitizePublishedCompanySummary: (value) => `summary:${value}`
      };
    },
    companyIntroRestoreService: () => {
      calls.push("companyIntroRestoreService");
      return {
        sanitizePublishedCompanyIntroAfterRegeneration: (value) => `published:${value}`,
        restoreMergedCompanyIntro: (value) => `intro:${value}`
      };
    },
    companyEvidenceSyncService: ({ companyEvidenceService }) => {
      calls.push("companyEvidenceSyncService");
      assert.equal(companyEvidenceService.evidence, true);
      return { synchronizePublishedCompanyEvidence: () => "sync-evidence" };
    },
    fieldSupplementService: () => {
      calls.push("fieldSupplementService");
      return { maybeSupplementLowQualityFields: () => "supplement" };
    },
    regenerationEvidenceService: () => {
      calls.push("regenerationEvidenceService");
      return {
        buildQaExtractionEvidence: () => "qa-evidence",
        appendRegenerationCoverageAudit: () => "coverage"
      };
    },
    regenerationDraftBuilder: () => {
      calls.push("regenerationDraftBuilder");
      return { buildRegenerationDraftData: () => "draft-data" };
    },
    regenerationDraftQueueService: () => {
      calls.push("regenerationDraftQueueService");
      return { queueRegenerationDraft: () => "queue" };
    },
    regenerationAutoApprovalService: ({ approveDraftInState }) => {
      calls.push("regenerationAutoApprovalService");
      assert.equal(typeof approveDraftInState, "function");
      return { maybeAutoApproveRegenerationDraft: () => "auto" };
    },
    regenerationCompareService: () => {
      calls.push("regenerationCompareService");
      return { buildAndAuditRegenerationCompare: () => "compare" };
    },
    regenerationMaterialBuilder: () => {
      calls.push("regenerationMaterialBuilder");
      return {
        buildRegenerationMaterial: () => "material",
        updateRegenerationMaterialSources: () => "update-material"
      };
    },
    buildCurrentEntrySource: () => "current-source",
    regenerationSourceHydrationService: () => {
      calls.push("regenerationSourceHydrationService");
      return {
        mergeClientRegenerateSources: () => "merge-sources",
        resolvePendingUploadedSources: () => "resolve-uploaded",
        hydrateManualUrlSources: () => "hydrate-url"
      };
    },
    regenerationPersistenceService: ({
      approveDraftInState,
      synchronizePublishedCompanyEvidence
    }) => {
      calls.push("regenerationPersistenceService");
      assert.equal(typeof approveDraftInState, "function");
      assert.equal(synchronizePublishedCompanyEvidence(), "sync-evidence");
      return {
        readRegenerationState: () => "read-regeneration",
        persistRegenerationState: () => "persist-regeneration"
      };
    }
  };
}
