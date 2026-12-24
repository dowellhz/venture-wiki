const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowActionContext } = require("../entry/entry-workflow-action-context.js");

test("entry workflow action context prepares action dependencies from infrastructure", () => {
  const calls = [];
  const workflowRepository = { repo: true };
  const readWorkflowResponseState = () => "state";
  const actions = createEntryWorkflowActionContext({
    workflowDependencies: {
      isStructuredCompanyIntro: () => true,
      buildCompanyIntroFromDraftSections: () => "intro",
      companyDraftQualityPolicy: () => ({ profile: "company" }),
      autoFixDraftService: (deps) => {
        calls.push(["autoFix", deps]);
        return {
          autoFixDraft: () => "auto",
          applyAutoFixDraftRecords: () => "apply",
          appendAutoFixAudit: () => "audit"
        };
      },
      sourceRefActionService: (deps) => {
        calls.push(["sourceRef", deps]);
        return {
          removeEntrySourceRef: () => "remove",
          ignoreEntrySourceWarning: () => "ignore"
        };
      },
      deleteActionService: (deps) => {
        calls.push(["delete", deps]);
        return { deleteEntry: () => "delete" };
      },
      rejectDraftActionService: (deps) => {
        calls.push(["reject", deps]);
        return { rejectDraft: () => "reject" };
      }
    },
    infrastructure: {
      workflowRepository,
      draftNormalizer: { draft: true },
      legacyActionStateAdapters: {
        autoFixDraft: { auto: true },
        sourceRef: { source: true },
        deleteEntry: { delete: true },
        rejectDraft: { reject: true }
      },
      sourceHelpers: {
        cleanDraftSources: () => []
      },
      capabilities: {
        canUseAutoFixDraftRepository: () => true,
        canUseSourceRefRepository: () => true,
        canUseEntryDeleteRepository: () => true,
        canUseDraftRejectRepository: () => true,
        readWorkflowResponseState
      }
    },
    options: {
      cleanPublicPageText: (value) => value,
      minParsedTextLength: 20,
      cleanText: (value) => value,
      isUsableSourcePage: () => true,
      normalizeWikiText: (value) => value,
      normalizeType: (value) => value,
      normalizeCompanyIntroText: (value) => value,
      ensureDetailedCompanyIntro: (value) => value,
      normalizeSections: (_type, sections) => sections,
      syncCompanyIntroSection: (_type, sections) => sections,
      now: () => "now",
      appendAuditEvent: async () => {},
      vectorStore: { vector: true },
      postgresWikiStore: { store: true },
      eventBus: { publish: () => {} }
    }
  });

  assert.deepEqual(calls.map((call) => call[0]), ["autoFix", "sourceRef", "delete", "reject"]);
  assert.equal(calls[0][1].workflowRepository, workflowRepository);
  assert.equal(calls[0][1].readWorkflowResponseState, readWorkflowResponseState);
  assert.deepEqual(calls[1][1].legacyStateAdapter, { source: true });
  assert.equal(calls[2][1].eventBus.publish(), undefined);
  assert.equal(actions.autoFixDraft(), "auto");
  assert.equal(actions.applyAutoFixDraftRecords(), "apply");
  assert.equal(actions.appendAutoFixAudit(), "audit");
  assert.equal(actions.removeEntrySourceRef(), "remove");
  assert.equal(actions.ignoreEntrySourceWarning(), "ignore");
  assert.equal(actions.deleteEntry(), "delete");
  assert.equal(actions.rejectDraft(), "reject");
});
