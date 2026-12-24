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

test("auto approval queues async lint when persisted jobs are available", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const lintCalls = [];
  const queuedJobs = [];
  const auditEvents = [];
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async (type, payload) => auditEvents.push({ type, payload }),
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
    normalizer,
    autoApproveDraft: async ({ state: currentState, draftId }) => {
      const draft = currentState.drafts.find((item) => item.id === draftId);
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      currentState.entries.push({ ...draft, id: "entry_auto", status: "已发布" });
      return { ok: true, entryId: "entry_auto", state: currentState };
    },
    autoLintState: async ({ actor, autoApply }) => {
      const result = { ok: true, actor, autoApply, health: { score: 100 }, autoApplied: lintCalls.length ? [] : [{ id: "exec1" }] };
      lintCalls.push(result);
      return result;
    },
    enqueuePersistedJob: async (jobId, metadata) => {
      if (metadata.type === "material-vector-index") {
        throw new Error("vector queue unavailable");
      }
      queuedJobs.push({ jobId, metadata });
      return { ok: true, accepted: true, queued: true, jobId, status: "queued" };
    }
  });

  const result = await service.ingestMaterials({
    companyName: "自动清洗测试公司",
    materials: [{
      title: "测试资料.md",
      text: "自动清洗测试公司是一家企业服务公司。",
      path: "browser-local://测试资料.md",
      sourceType: "上传文件"
    }],
    uploader: "测试用户",
    channel: "测试上传"
  });

  assert.equal(result.ok, true);
  assert.equal(lintCalls.length, 0);
  const lintJob = queuedJobs.find((job) => job.metadata.type === "wiki-lint");
  assert.ok(lintJob);
  assert.equal(lintJob.metadata.payload.actor, "测试用户");
  assert.equal(lintJob.metadata.payload.verifyActor, "测试用户复检");
  assert.equal(state.drafts.length, 0);
  assert.equal(state.entries.length, 1);
  assert.equal(
    auditEvents.some((event) => (
      event.type === "postgres.vector_index.queue_failed"
      && event.payload.reason === "vector queue unavailable"
    )),
    true
  );
});

test("researchCompany reads initial state through injected repository without direct full-state read", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  let adapterReadCalled = false;
  let savedState = null;
  let idCounter = 0;
  const loadedCompanyNames = [];
  const service = createIngestService({
    ingestStateRepository: {
      mode: "local",
      loadContext: async ({ companyName }) => {
        adapterReadCalled = true;
        loadedCompanyNames.push(companyName);
        return state;
      },
      prepareApprovalState: async (target) => target,
      readResponseState: async (target) => target,
      reloadState: async () => state,
      saveState: async (next) => {
        savedState = next;
      }
    },
    appendAuditEvent: async () => {},
    crawlerService: {
      fetchPublicPage: async (url) => url.includes("/empty")
        ? { url, title: "空页面", text: "" }
        : {
            url,
            title: "适配器补全公司官网",
            text: "适配器补全公司为企业客户提供知识管理软件。"
          }
    },
    researchAgentService: {},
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
    id: (prefix) => `${prefix}_research_adapter_${++idCounter}`,
    now: () => "2026/7/3 12:00:00",
    normalizer
  });

  const result = await service.researchCompany({
    companyName: "适配器补全公司",
    actor: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.equal(adapterReadCalled, true);
  assert.equal(savedState, state);
  assert.equal(state.drafts.length, 1);
  assert.equal(state.drafts[0].title, "适配器补全公司");
  assert.equal(state.sources[0].type, "AI 分析结果");
  assert.deepEqual(loadedCompanyNames, ["适配器补全公司"]);

  const invalid = await service.researchCompany({ companyName: "  " });
  assert.equal(invalid.ok, false);

  const fetched = await service.researchCompany({
    companyName: "适配器补全公司",
    urls: [" ", "https://example.com/company"],
    actor: "测试用户"
  });
  assert.equal(fetched.ok, true);
  assert.equal(fetched.fetchedSources.length, 1);
  assert.equal(fetched.fetchedSources[0].url, "https://example.com/company");
  assert.deepEqual(loadedCompanyNames, ["适配器补全公司", "适配器补全公司"]);

  const emptyFetched = await service.researchCompany({
    companyName: "空页面补全公司",
    urls: ["https://example.com/empty"]
  });
  assert.equal(emptyFetched.ok, true);
  assert.deepEqual(emptyFetched.fetchedSources, []);
  assert.deepEqual(loadedCompanyNames, [
    "适配器补全公司",
    "适配器补全公司",
    "空页面补全公司"
  ]);
});
