"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createEntryRegenerationCommand,
  shouldUseRepositoryAutoApproval
} = require("../entry/entry-regeneration-command.js");
const {
  createEntryRegenerationPersistenceService
} = require("../entry/entry-regeneration-persistence-service.js");
const {
  createEntryWorkflowRepositoryCapabilities
} = require("../entry/entry-workflow-repository-capabilities.js");
const { createWikiRepository } = require("../repositories/wiki-repository.js");

test("repository regeneration persists a draft before automatic repository approval", async () => {
  const calls = [];
  const state = createRepositoryState();
  const command = createEntryRegenerationCommand(createCommandDependencies({
    state,
    calls,
    approveDraft: async (payload) => {
      calls.push(["approve", payload]);
      return { ok: true, entryId: "entry1", state: { response: "approved" }, publicationVersion: { ok: true, id: "version1", entryId: "entry1", versionNo: 1 } };
    }
  }));

  const result = await command.regenerateEntryDraft({
    entryId: "entry1",
    actor: "自动更新",
    autoApprove: true,
    targetFields: ["技术与产品壁垒", "竞争格局与差异化"]
  });

  assert.equal(result.ok, true);
  assert.equal(result.autoApproved, true);
  assert.equal(result.publicationVersion.id, "version1");
  assert.deepEqual(result.state, { response: "approved" });
  assert.deepEqual(calls.map(([name]) => name), ["persist", "approve", "compare"]);
  const persistPayload = calls[0][1];
  assert.equal(persistPayload.autoApprove, false);
  assert.equal(persistPayload.approval, null);
  const approvalPayload = calls[1][1];
  assert.equal(approvalPayload.draftId, "draft1");
  assert.equal(approvalPayload.autoApproved, true);
  assert.deepEqual(approvalPayload.targetFields, ["技术与产品壁垒", "竞争格局与差异化"]);
});

test("repository regeneration retains the committed draft when automatic approval is blocked", async () => {
  const calls = [];
  const state = createRepositoryState();
  const command = createEntryRegenerationCommand(createCommandDependencies({
    state,
    calls,
    approveDraft: async () => {
      calls.push(["approve"]);
      return { ok: false, error: "质量门阻断", retryable: true };
    }
  }));

  const result = await command.regenerateEntryDraft({
    entryId: "entry1",
    actor: "自动更新",
    autoApprove: true
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "质量门阻断");
  assert.equal(result.draftId, "draft1");
  assert.equal(result.entryId, "entry1");
  assert.equal(result.autoApproved, false);
  assert.equal(result.contentRetained, true);
  assert.deepEqual(calls.map(([name]) => name), ["persist", "approve"]);
  assert.equal(calls[0][1].autoApprove, false);
});

test("repository regeneration stops before approval when the entry revision changes", async () => {
  const calls = [];
  const state = createRepositoryState();
  const command = createEntryRegenerationCommand(createCommandDependencies({
    state,
    calls,
    approveDraft: async () => {
      calls.push(["approve"]);
      return { ok: true };
    },
    persistenceResult: {
      ok: false,
      code: "ENTRY_REVISION_CONFLICT",
      error: "Entry changed during regeneration; generated draft retained for review.",
      retainedDraftId: "draft1",
      draftId: "draft1",
      entryId: "entry1",
      contentRetained: true,
      autoApproved: false
    }
  }));

  const result = await command.regenerateEntryDraft({
    entryId: "entry1",
    actor: "自动更新",
    autoApprove: true
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.contentRetained, true);
  assert.deepEqual(calls.map(([name]) => name), ["persist"]);
});

test("regeneration repository capability requires approval transactions only for auto approval", () => {
  const store = {
    readEntrySourceState() {},
    commitRegenerationDraftState() {}
  };
  const capabilities = createEntryWorkflowRepositoryCapabilities({ postgresWikiStore: store });

  assert.equal(capabilities.canUseRegenerationRepository({ autoApprove: false }), true);
  assert.equal(capabilities.canUseRegenerationRepository({ autoApprove: true }), false);

  store.readDraftApprovalState = () => {};
  store.commitApprovedDraftState = () => {};
  const complete = createEntryWorkflowRepositoryCapabilities({
    postgresWikiStore: store,
    workflowRepository: {
      drafts: {
        readApprovalBundle() {},
        commitApproval() {}
      }
    }
  });
  assert.equal(complete.canUseRegenerationRepository({ autoApprove: true }), true);
});

test("repository automatic approval selection requires a marked state and an approval command", () => {
  assert.equal(shouldUseRepositoryAutoApproval({
    state: { __repositoryBackedRegeneration: true },
    payload: { autoApprove: true },
    approveDraft() {}
  }), true);
  assert.equal(shouldUseRepositoryAutoApproval({
    state: { __repositoryBackedRegeneration: true },
    payload: { autoApprove: false },
    approveDraft() {}
  }), false);
  assert.equal(shouldUseRepositoryAutoApproval({
    state: {},
    payload: { autoApprove: true },
    approveDraft() {}
  }), false);
});

test("Postgres regeneration refuses an unsafe full-state fallback when repository capabilities are incomplete", async () => {
  const persistence = createEntryRegenerationPersistenceService({
    postgresWikiStore: { isEnabled: () => true },
    canUseRegenerationRepository: () => false,
    localStateAdapter: {
      readRegenerationState: async () => {
        throw new Error("local fallback must not run");
      },
      persistRegenerationState: async () => {},
      replayRegenerationOnLatestState: async () => {}
    }
  });

  await assert.rejects(
    () => persistence.readRegenerationState({ entryId: "entry1", autoApprove: true }),
    /full-state fallback is disabled/
  );
});

test("authoritative regeneration mode never constructs or calls a local state adapter", async () => {
  const persistence = createEntryRegenerationPersistenceService({
    allowLocalStateFallback: false,
    postgresWikiStore: { isEnabled: () => true },
    canUseRegenerationRepository: () => false,
    readState: async () => {
      throw new Error("full state read must not run");
    },
    writeState: async () => {
      throw new Error("full state write must not run");
    }
  });

  await assert.rejects(
    () => persistence.readRegenerationState({ entryId: "entry1" }),
    { code: "ENTRY_WORKFLOW_REPOSITORY_REQUIRED", retryable: false }
  );
  assert.equal(persistence.replayRegenerationOnLatestState, null);
});

test("repository regeneration commit carries the read revision and returns a retained conflict", async () => {
  let commitPayload = null;
  const state = {
    __repositoryBackedRegeneration: true,
    entries: [{ id: "entry1", entryRevision: 4, sourceIds: [] }],
    sources: [{ id: "source1" }],
    drafts: [],
    pipeline: []
  };
  const persistence = createEntryRegenerationPersistenceService({
    postgresWikiStore: {
      commitRegenerationDraftState: async payload => {
        commitPayload = payload;
        return {
          ok: false,
          code: "ENTRY_REVISION_CONFLICT",
          retainedDraftId: "draft1",
          contentRetained: true,
          error: "changed"
        };
      }
    },
    readWorkflowResponseState: async () => ({ response: "current" }),
    canUseRegenerationRepository: () => true,
    localStateAdapter: {
      readRegenerationState: async () => state,
      persistRegenerationState: async () => {},
      replayRegenerationOnLatestState: async () => {}
    }
  });

  const result = await persistence.persistRegenerationState({
    state,
    payload: {},
    originalEntryId: "entry1",
    draft: { id: "draft1" },
    pipelineItem: { id: "pipeline1" },
    autoApprove: false,
    previousEntrySnapshot: { id: "entry1", entryRevision: 4 }
  });

  assert.equal(commitPayload.expectedEntryRevision, 4);
  assert.equal(result.ok, false);
  assert.equal(result.code, "ENTRY_REVISION_CONFLICT");
  assert.equal(result.draftId, "draft1");
  assert.equal(result.contentRetained, true);
  assert.deepEqual(result.state, { response: "current" });
});

function createRepositoryState() {
  return {
    __repositoryBackedRegeneration: true,
    entries: [{
      id: "entry1",
      title: "测试公司",
      type: "公司",
      status: "已发布",
      summary: "原摘要",
      companyIntro: "测试公司提供企业软件。",
      sections: { 公司简介: "测试公司提供企业软件。" },
      sourceIds: ["source1"]
    }],
    sources: [{
      id: "source1",
      title: "测试公司资料",
      parsedText: "测试公司提供企业软件，并已获得客户验证。",
      usedBy: ["entry1"]
    }],
    drafts: [],
    pipeline: []
  };
}

function createCommandDependencies({ state, calls, approveDraft, persistenceResult = null }) {
  return {
    readRegenerationState: async () => state,
    wikiRepository: createWikiRepository,
    mergeClientRegenerateSources: () => {},
    normalizeRegenerateSource: (source) => source,
    resolvePendingUploadedSources: async () => {},
    hydrateManualUrlSources: async () => {},
    hydrateArchivedUploadedText: async () => {},
    filterRegenerationSourcePages: async () => {},
    currentEntrySourceBuilder: () => ({
      id: "current1",
      title: "测试公司 当前正文",
      type: "当前正文",
      parsedText: "测试公司原有正文。",
      usedBy: ["entry1"]
    }),
    id: () => "id1",
    now: () => "2026-08-12T00:00:00.000Z",
    cleanText: (value) => String(value || ""),
    sortSourcesByTrustPriority: (sources) => sources,
    buildRegenerationMaterialText: () => "测试公司提供企业软件，并已获得客户验证。",
    isUsableSourcePage: () => true,
    buildQaExtractionEvidence: async () => "",
    qaService: null,
    normalizeWikiText: (value) => String(value || ""),
    appendAuditEvent: async () => {},
    buildRegenerationMaterial: ({ entry, sources, text }) => ({ title: entry.title, type: entry.type, sources, text }),
    modelAnalysisService: {
      analyzeMaterial: async () => ({
        title: "测试公司",
        type: "公司",
        sections: {
          技术与产品壁垒: "产品已获得客户验证。",
          竞争格局与差异化: "与传统人工方案相比交付效率更高。"
        }
      })
    },
    buildRegenerationDraftData: ({ analysis }) => ({
      summary: "原摘要",
      companyIntro: "测试公司提供企业软件。",
      companyIntroData: {},
      selectedSections: analysis.sections,
      formattedSections: {},
      fieldEvidence: {}
    }),
    traceApprovalSectionState: async () => {},
    maybeSupplementLowQualityFields: async () => ({}),
    updateRegenerationMaterialSources: (material) => material,
    queueRegenerationDraft: async ({ repo }) => {
      const draft = {
        id: "draft1",
        title: "测试公司",
        type: "公司",
        sections: { 技术与产品壁垒: "产品已获得客户验证。" },
        sourceIds: ["source1"]
      };
      const pipelineItem = { id: "pipeline1", status: "待更新" };
      repo.addDraft(draft);
      repo.addPipelineItem(pipelineItem);
      return { draft, pipelineItem };
    },
    maybeAutoApproveRegenerationDraft: async () => {
      throw new Error("in-memory auto approval must not run for repository regeneration");
    },
    persistRegenerationState: async (payload) => {
      calls.push(["persist", payload]);
      return persistenceResult || { ok: true, state: { response: "draft-persisted" }, entryId: "entry1", autoApproved: false };
    },
    approveDraft,
    buildAndAuditRegenerationCompare: async (payload) => {
      calls.push(["compare", payload]);
      return { entryId: payload.persisted.entryId, compareReport: { kind: "test" } };
    },
    clonePlainObject: (value) => JSON.parse(JSON.stringify(value))
  };
}
