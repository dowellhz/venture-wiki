const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowInfrastructureContext } = require("../entry/entry-workflow-infrastructure-context.js");

test("entry workflow infrastructure context builds repository, adapters, helpers and capabilities", () => {
  const calls = {};
  const workflowRepository = { repo: true };
  const stateWriter = { write: async () => {} };
  const context = createEntryWorkflowInfrastructureContext({
    workflowDependencies: {
      draftNormalizationService: (deps) => {
        calls.draftNormalizationService = deps;
        return { draft: true };
      },
      entryContentNormalizer: (deps) => {
        calls.entryContentNormalizer = deps;
        return { entry: true };
      },
      companyEvidenceService: () => ({ evidence: true }),
      wikiRepositoryV2: () => {
        throw new Error("factory should not run when repository is injected");
      },
      draftEvidenceGuard: () => "no-evidence",
      workflowSourceUtils: (deps) => {
        calls.workflowSourceUtils = deps;
        return { cleanDraftSources: () => [] };
      },
      workflowRepositoryCapabilities: (deps) => {
        calls.workflowRepositoryCapabilities = deps;
        return { readWorkflowResponseState: () => "state" };
      },
      workflowActionStateAdapters: (deps) => {
        calls.workflowActionStateAdapters = deps;
        return { stateWriter };
      },
      autoFixDraftStateAdapter: () => {},
      sourceRefStateAdapter: () => {},
      deleteStateAdapter: () => {},
      rejectDraftStateAdapter: () => {}
    },
    options: {
      readState: async () => ({}),
      writeState: async () => {},
      now: () => "now",
      cleanText: (value) => value,
      cleanPublicPageText: (value) => value,
      minParsedTextLength: 20,
      normalizeWikiText: (value) => value,
      normalizeCompanyIntroText: (value) => value,
      normalizeType: (value) => value,
      normalizeSections: (_type, sections) => sections,
      syncCompanyIntroSection: (_type, sections) => sections,
      vectorStore: { vector: true },
      postgresWikiStore: { store: true },
      wikiRepositoryV2: workflowRepository,
      readClientState: async () => ({})
    }
  });

  assert.equal(context.workflowRepository, workflowRepository);
  assert.deepEqual(context.companyEvidenceService, { evidence: true });
  assert.deepEqual(context.draftNormalizer, { draft: true });
  assert.deepEqual(context.entryContentNormalizer, { entry: true });
  assert.equal(context.legacyActionStateAdapters.stateWriter, stateWriter);
  assert.equal(context.capabilities.readWorkflowResponseState(), "state");
  assert.equal(context.sourceHelpers.cleanDraftSources().length, 0);
  assert.equal(calls.workflowRepositoryCapabilities.hasInjectedWorkflowRepository, true);
  assert.equal(calls.workflowRepositoryCapabilities.workflowRepository, workflowRepository);
  assert.equal(calls.workflowActionStateAdapters.vectorStore.vector, true);
  assert.throws(() => context.approveDraftInStateHandler.call(), /approveDraftInState/);
});

test("entry workflow infrastructure does not construct local adapters for authoritative storage", () => {
  const context = createEntryWorkflowInfrastructureContext({
    workflowDependencies: {
      draftNormalizationService: () => ({}),
      entryContentNormalizer: () => ({}),
      companyEvidenceService: () => ({}),
      wikiRepositoryV2: () => ({}),
      draftEvidenceGuard: () => false,
      workflowSourceUtils: () => ({}),
      workflowRepositoryCapabilities: () => ({}),
      workflowActionStateAdapters: () => {
        throw new Error("local adapters must not be constructed");
      }
    },
    options: {
      allowLocalStateFallback: false,
      readState: async () => ({}),
      writeState: async () => {
        throw new Error("full state write must not run");
      },
      cleanText: (value) => value,
      cleanPublicPageText: (value) => value,
      minParsedTextLength: 20,
      normalizeWikiText: (value) => value,
      normalizeCompanyIntroText: (value) => value,
      normalizeType: (value) => value,
      normalizeSections: (_type, sections) => sections,
      syncCompanyIntroSection: (_type, sections) => sections,
      wikiRepositoryV2: {}
    }
  });

  assert.deepEqual(context.legacyActionStateAdapters, {
    stateWriter: null,
    sourceRef: null,
    autoFixDraft: null,
    deleteEntry: null,
    rejectDraft: null
  });
});
