const test = require("node:test");
const assert = require("node:assert/strict");
const { createIngestService, analyzeMaterialLocally, normalizeAnalysisResult } = require("../ingest/ingest-service.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES, investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");

function createNormalizer() {
  return createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
}

function createState() {
  return {
    entries: [],
    drafts: [],
    sources: [],
    pipeline: [],
    audit: [],
    companyTaxonomy: investmentFieldTaxonomy
  };
}


test("ingestMaterials skips duplicate source fingerprints", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const auditEvents = [];
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({ urls: [], pages: [], text: "" }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: {
      enrichCompanyMaterial: async () => ({ plan: { rounds: 0, gaps: [], queries: [] }, urls: [], pages: [], text: "" })
    },
    modelAnalysisService: {
      analyzeMaterial: async (material) => normalizeAnalysisResult({
        ...analyzeMaterialLocally(material, deps),
        engine: "local"
      }, deps)
    },
    materialArchive: { archiveMaterial: async () => "/tmp/archive" },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_test_${Math.random().toString(36).slice(2, 6)}`,
    now: () => "2026/6/14 16:00:00",
    normalizer
  });
  const payload = {
    companyName: "重复测试公司",
    materials: [{ title: "重复资料.md", text: "重复测试公司是一家企业服务公司。", path: "https://example.com/a?utm_source=x" }],
    uploader: "测试用户",
    channel: "测试上传"
  };

  await service.ingestMaterials(payload);
  await service.ingestMaterials({
    ...payload,
    materials: [{ title: "重复资料副本.md", text: "重复测试公司是一家企业服务公司。", path: "https://example.com/a" }]
  });

  assert.equal(state.sources.length, 1);
  assert.equal(state.drafts.length, 1);
  assert.equal(auditEvents.some((event) => event.type === "source.duplicate.skip"), true);
});

test("ingestMaterials allows reupload when duplicate source is orphaned", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const auditEvents = [];
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({ urls: [], pages: [], text: "" }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: {
      enrichCompanyMaterial: async () => ({ plan: { rounds: 0, gaps: [], queries: [] }, urls: [], pages: [], text: "" })
    },
    modelAnalysisService: {
      analyzeMaterial: async (material) => normalizeAnalysisResult({
        ...analyzeMaterialLocally(material, deps),
        engine: "local"
      }, deps)
    },
    materialArchive: { archiveMaterial: async () => "/tmp/archive" },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_test_${Math.random().toString(36).slice(2, 6)}`,
    now: () => "2026/6/14 16:00:00",
    normalizer
  });
  const payload = {
    companyName: "重传测试公司",
    materials: [{ title: "重传资料.md", text: "重传测试公司是一家机器人公司。", path: "browser-local://重传资料.md" }],
    uploader: "测试用户",
    channel: "测试上传"
  };

  await service.ingestMaterials(payload);
  state.drafts = [];
  await service.ingestMaterials(payload);

  assert.equal(state.sources.length, 2);
  assert.equal(state.drafts.length, 1);
  assert.equal(auditEvents.some((event) => event.type === "source.duplicate.skip"), false);
});

test("ingestMaterials retries stale final write by replaying on latest state", async () => {
  const initialState = createState();
  const latestState = createState();
  latestState.entries.push({
    id: "entry_concurrent",
    title: "并发新增公司",
    type: "公司",
    status: "已发布",
    summary: "并发任务新增的条目。",
    companyIntro: "并发任务新增的条目。",
    sections: {},
    sourceIds: [],
    tags: [],
    versions: []
  });
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const auditEvents = [];
  let readCalls = 0;
  let writeCalls = 0;
  let persistedState = null;
  const service = createIngestService({
    readState: async () => {
      readCalls += 1;
      return JSON.parse(JSON.stringify(readCalls === 1 ? initialState : latestState));
    },
    writeState: async (nextState) => {
      writeCalls += 1;
      if (writeCalls === 1) {
        throw new Error("State changed during long-running task; refusing stale content overwrite.");
      }
      persistedState = nextState;
    },
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({ urls: [], pages: [], text: "" }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: {
      enrichCompanyMaterial: async () => ({ plan: { rounds: 0, gaps: [], queries: [] }, urls: [], pages: [], text: "" })
    },
    modelAnalysisService: {
      analyzeMaterial: async (material) => normalizeAnalysisResult({
        ...analyzeMaterialLocally(material, deps),
        engine: "local"
      }, deps)
    },
    materialArchive: { archiveMaterial: async () => "/tmp/archive" },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_retry`,
    now: () => "2026/6/23 16:00:00",
    normalizer,
    autoApproveDraft: async ({ state: currentState, draftId }) => {
      const draft = currentState.drafts.find((item) => item.id === draftId);
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      currentState.entries.unshift({ ...draft, id: "entry_retry", status: "已发布" });
      return { ok: true, entryId: "entry_retry", entryTitle: draft.title, state: currentState };
    }
  });

  const result = await service.ingestMaterials({
    companyName: "重试入库公司",
    materials: [{ title: "重试资料.md", text: "重试入库公司是一家企业服务公司。", path: "browser-local://重试资料.md" }],
    uploader: "测试用户",
    channel: "测试上传"
  });

  assert.equal(result.ok, true);
  assert.equal(writeCalls, 2);
  assert.equal(result.entryId, "entry_retry");
  assert.equal(persistedState.entries.some((entry) => entry.id === "entry_concurrent"), true);
  assert.equal(persistedState.entries.some((entry) => entry.id === "entry_retry"), true);
  assert.equal(persistedState.sources.length, 1);
  assert.equal(persistedState.pipeline.length, 1);
  assert.equal(persistedState.drafts.length, 0);
  assert.equal(auditEvents.some((event) => event.type === "materials.ingest.stale_retry"), true);
});

test("ingestMaterials can persist generated source draft and pipeline through repository", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const committed = [];
  const service = createIngestService({
    ingestStateRepository: {
      mode: "repository",
      loadContext: async () => state,
      prepareApprovalState: async (target) => target,
      readResponseState: async () => ({ entries: [{ id: "client_entry" }], drafts: [], sources: [], pipeline: [] }),
      commitResults: async (results) => {
        committed.push(...results);
        return { ok: true };
      }
    },
    appendAuditEvent: async () => {},
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({ urls: [], pages: [], text: "" }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: {
      enrichCompanyMaterial: async () => ({ plan: { rounds: 0, gaps: [], queries: [] }, urls: [], pages: [], text: "" })
    },
    modelAnalysisService: {
      analyzeMaterial: async (material) => normalizeAnalysisResult({
        ...analyzeMaterialLocally(material, deps),
        engine: "local"
      }, deps)
    },
    materialArchive: { archiveMaterial: async () => "/tmp/archive" },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_repo`,
    now: () => "2026/6/25 18:00:00",
    normalizer,
    eventBus: null
  });

  const result = await service.ingestMaterials({
    companyName: "仓储提交公司",
    materials: [{ title: "仓储资料.md", text: "仓储提交公司是一家企业服务公司。", path: "browser-local://仓储资料.md" }],
    uploader: "测试用户",
    channel: "测试上传",
    autoApprove: false
  });

  assert.equal(result.ok, true);
  assert.ok(committed.length >= 2, "generated draft must be saved before the final pipeline commit");
  assert.equal(committed[0].source.id, "src_repo");
  assert.equal(committed[0].draft.id, "draft_repo");
  assert.equal(committed[0].pipelineItem, undefined);
  assert.equal(committed.at(-1).pipelineItem.id, "pipe_repo");
  assert.ok(committed.every(item => item.draft.id === "draft_repo"));
  assert.deepEqual(result.state.entries, [{ id: "client_entry" }]);
  assert.equal(state.sources.length, 1);
  assert.equal(state.drafts.length, 1);
  assert.equal(state.pipeline.length, 1);
});

test("repository ingest defers classification until the final committed company is readable", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const approvalOptions = [];
  const classifications = [];
  const commits = [];
  const service = createIngestService({
    ingestStateRepository: {
      mode: "repository",
      loadContext: async () => state,
      prepareApprovalState: async (target) => target,
      refreshContext: async (target) => target,
      readResponseState: async () => ({ entries: [], drafts: [], sources: [], pipeline: [] }),
      commitResults: async () => ({ ok: true }),
      commitApproval: async (payload) => {
        commits.push(payload);
        return {
          ok: true,
          entryId: "entry_final_company",
          mergedIntoEntryId: "entry_final_company",
          skippedEntryId: payload.entry.id
        };
      }
    },
    appendAuditEvent: async () => {},
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({ urls: [], pages: [], text: "" }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: {
      enrichCompanyMaterial: async () => ({
        plan: { rounds: 0, gaps: [], queries: [] },
        urls: [],
        pages: [],
        text: ""
      })
    },
    modelAnalysisService: {
      analyzeMaterial: async (material) => normalizeAnalysisResult({
        ...analyzeMaterialLocally(material, deps),
        engine: "local"
      }, deps)
    },
    materialArchive: { archiveMaterial: async () => "/tmp/archive" },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_final_classification`,
    now: () => "2026/7/30 13:00:00",
    normalizer,
    autoApproveDraft: async ({ state: currentState, draftId }, options) => {
      approvalOptions.push(options);
      const draft = currentState.drafts.find((item) => item.id === draftId);
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      currentState.entries.push({
        ...draft,
        id: "entry_generated_company",
        status: "已发布"
      });
      return {
        ok: true,
        entryId: "entry_generated_company",
        entryTitle: draft.title,
        state: currentState
      };
    },
    refreshCommittedCompanyDirectoryClassification: async (payload) => {
      classifications.push(payload);
      return { ok: true, pending: false };
    }
  });

  const result = await service.ingestMaterials({
    companyName: "最终分类测试公司",
    materials: [{
      title: "最终分类资料.md",
      text: "最终分类测试公司是一家为企业客户提供软件服务的公司。",
      path: "browser-local://最终分类资料.md"
    }],
    uploader: "融资雷达后台",
    channel: "融资雷达"
  });

  assert.equal(result.ok, true);
  assert.equal(approvalOptions[0].deferCompanyDirectoryClassificationUntilCommitted, true);
  assert.equal(commits.length, 1);
  assert.deepEqual(classifications, [{
    entryId: "entry_final_company",
    actor: "融资雷达后台",
    draftId: "draft_final_classification"
  }]);
  assert.equal(result.entryId, "entry_final_company");
});
