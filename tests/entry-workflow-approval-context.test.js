const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowApprovalContext } = require("../entry/entry-workflow-approval-context.js");

test("entry workflow approval context prepares approval command dependencies", () => {
  const calls = {};
  const workflowRepository = { repo: true };
  const readWorkflowResponseState = () => "state";
  const approveDraftInStateHandler = { call: () => "approve-state" };
  const context = createEntryWorkflowApprovalContext({
    workflowDependencies: {
      wikiRepository: { wiki: true },
      mergePublishedCompanyAliases: () => "aliases",
      personCeoIngestService: () => ({ upsertCeoPersonsForCompany: () => ({ ok: true }) }),
      enqueuePersonCeoEnrichmentJobs: () => [],
      entryPostPublishHooks: (deps) => {
        calls.entryPostPublishHooks = deps;
        return { hooks: true };
      },
      mergeDraftIntoExistingEntry: () => "merge",
      approvalContentPreparationService: (deps) => {
        calls.approvalContentPreparationService = deps;
        return { prepareApprovalContent: () => "prepare" };
      },
      publishedEntryBuilder: (deps) => {
        calls.publishedEntryBuilder = deps;
        return { buildPublishedEntryFromDraft: () => "build" };
      },
      approvalQualityGateService: (deps) => {
        calls.approvalQualityGateService = deps;
        return { evaluateApprovalQualityGate: () => "quality" };
      },
      approvalFinalizeService: (deps) => {
        calls.approvalFinalizeService = deps;
        return { finalizeApprovedDraft: () => "finalize" };
      },
      companyDraftQualityPolicy: () => ({ profile: "company" }),
      companyEvidenceSyncService: (deps) => {
        calls.companyEvidenceSyncService = deps;
        return { synchronizePublishedCompanyEvidence: () => "sync" };
      },
      traceApprovalSectionState: () => "trace",
      draftApprovalRepositoryService: (deps) => {
        calls.draftApprovalRepositoryService = deps;
        return { approveDraftWithRepository: () => "repo-approval" };
      }
    },
    infrastructure: {
      workflowRepository,
      hasNoEvidence: () => false,
      draftNormalizer: { draft: true },
      entryContentNormalizer: { entry: true },
      companyEvidenceService: { evidence: true },
      legacyActionStateAdapters: { stateWriter: { write: async () => {} } },
      capabilities: {
        canUseDraftApprovalRepository: () => true,
        readWorkflowResponseState
      },
      approveDraftInStateHandler
    },
    actions: {
      applyAutoFixDraftRecords: () => "apply",
      appendAutoFixAudit: () => "audit"
    },
    approvalContentHelpers: {
      sanitizePublishedCompanySummary: () => "summary",
      looksLikeCompanyIntroTemplateDump: () => false,
      firstUsefulSentence: () => "sentence",
      restoreMergedCompanyIntro: () => "restore",
      sanitizePublishedCompanyIntroAfterRegeneration: () => "intro"
    },
    options: {
      readState: async () => ({}),
      appendAuditEvent: async () => {},
      modelAnalysisService: {},
      minParsedTextLength: 20,
      id: () => "id1",
      now: () => "now",
      normalizeWikiText: (value) => value,
      normalizeCompanyIntroText: (value) => value,
      normalizeSections: (_type, sections) => sections,
      citationEvidenceService: { citation: true },
      enqueuePersistedJob: async () => {},
      eventBus: { publish: () => {} }
    }
  });

  const deps = context.approvalCommandDeps;
  assert.equal(deps.wikiRepository.wiki, true);
  assert.equal(deps.approveDraftWithRepository(), "repo-approval");
  assert.equal(deps.applyAutoFixDraftRecords(), "apply");
  assert.equal(deps.appendAutoFixAudit(), "audit");
  assert.equal(deps.pipeline.prepareApprovalContent(), "prepare");
  assert.equal(deps.pipeline.evaluateApprovalQualityGate(), "quality");
  assert.equal(deps.pipeline.buildPublishedEntryFromDraft(), "build");
  assert.equal(deps.pipeline.finalizeApprovedDraft(), "finalize");
  assert.equal(calls.draftApprovalRepositoryService.workflowRepository, workflowRepository);
  assert.equal(calls.draftApprovalRepositoryService.readWorkflowResponseState, readWorkflowResponseState);
  assert.equal(calls.draftApprovalRepositoryService.approveDraftInState, approveDraftInStateHandler.call);
  assert.equal(context.refreshCommittedCompanyDirectoryClassification, null);
  assert.equal(calls.approvalFinalizeService.postPublishHooks.hooks, true);
  assert.equal(calls.approvalFinalizeService.synchronizePublishedCompanyEvidence(), "sync");
  assert.equal(calls.companyEvidenceSyncService.companyEvidenceService.evidence, true);
  assert.equal(calls.companyEvidenceSyncService.citationEvidenceService.citation, true);
  assert.equal(calls.publishedEntryBuilder.companyEvidenceService.evidence, true);
});
