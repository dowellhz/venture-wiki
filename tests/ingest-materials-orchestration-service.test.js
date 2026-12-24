const test = require("node:test");
const assert = require("node:assert/strict");
const { createIngestMaterialsOrchestrationService } = require("../ingest/ingest-materials-orchestration-service.js");
const { buildSourceFingerprint } = require("../ingest-pipeline/source-draft-builder.js");

function createService(overrides = {}) {
  return createIngestMaterialsOrchestrationService({
    ingestStateRepository: {
      loadContext: async () => ({ entries: [], drafts: [], sources: [], pipeline: [] })
    },
    audit: { record: async () => {} },
    ingestMaterial: async () => {
      throw new Error("ingestMaterial should not be called");
    },
    ingestMarkdownEntry: async () => {
      throw new Error("ingestMarkdownEntry should not be called");
    },
    enrichMaterialWithPublicInfo: async (material) => material,
    persistIngestResultsWithStaleRetry: async ({ state, ingestResults }) => ({ state, ingestResults }),
    enqueueVectorIndexJobsFromResults: async () => {},
    reportCompanyResearchGroupProgress: () => {},
    timeCompanyGeneration: async (_operation, _label, _context, _meta, run) => run(),
    throwIfAborted: () => {},
    now: () => "2026-07-07T00:00:00.000Z",
    ...overrides
  });
}

test("ingest materials orchestration validates company name before loading ingest context", async () => {
  let loadContextCalled = false;
  const service = createService({
    ingestStateRepository: {
      loadContext: async () => {
        loadContextCalled = true;
        return {};
      }
    }
  });

  const result = await service.ingestMaterials({ entryType: "公司", companyName: "" });

  assert.equal(result.ok, false);
  assert.match(result.error, /公司名称不能为空/);
  assert.equal(loadContextCalled, false);
});

test("ingest stops before loading or generating when durable budget preparation is blocked", async () => {
  const blocked = { ok: false, code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED", retainedDraftId: "existing-draft" };
  const service = createService({ modelBudgetContextService: { prepare: async () => blocked },
    ingestStateRepository: { loadContext: async () => assert.fail("blocked budget must not start ingest") } });
  assert.equal(await service.ingestMaterials({ companyName: "Example" }), blocked);
});

test("ingest materials orchestration resolves staged uploaded material", async () => {
  const progress = [];
  const service = createService({
    documentExtractionService: {
      extractFile: async (payload) => ({
        ok: true,
        markdown: `# ${payload.filename}\n\n解析正文`,
        assets: [{ path: "asset.png" }],
        engine: "mock",
        stagedPath: payload.stagedPath
      })
    }
  });

  const result = await service.resolveUploadedMaterial({
    title: "上传资料.docx",
    mime: "application/docx",
    size: 12,
    stagedPath: "/tmp/uploaded.docx",
    text: ""
  }, {
    reportProgress: (item) => progress.push(item)
  });

  assert.match(result.text, /解析正文/);
  assert.deepEqual(result.assets, [{ path: "asset.png" }]);
  assert.equal(result.extractionEngine, "mock");
  assert.equal(progress[0].stage, "prepare");
});

test("ingest materials orchestration refreshes duplicate context after material enrichment", async () => {
  const refreshQueries = [];
  const enrichedMaterial = {
    title: "资料.md",
    text: "最终正文",
    companyName: "示例公司",
    publicPages: [{ url: "https://example.com/company" }]
  };
  const service = createService({
    ingestStateRepository: {
      loadContext: async () => ({ entries: [], drafts: [], sources: [], pipeline: [] }),
      refreshContext: async (state, query) => {
        refreshQueries.push(query);
        return state;
      }
    },
    enrichMaterialWithPublicInfo: async () => enrichedMaterial,
    ingestMaterial: async () => ({ skipped: true })
  });

  const result = await service.ingestMaterials({
    companyName: "示例公司",
    materials: [{ title: "资料.md", text: "初始正文" }]
  });

  assert.equal(result.ok, true);
  assert.deepEqual(refreshQueries[0].sourceFingerprints, [buildSourceFingerprint(enrichedMaterial)]);
});

test("ingest materials orchestration supplies the published company to public enrichment", async () => {
  const existingEntry = {
    id: "entry_biota",
    title: "Biota",
    type: "公司",
    status: "已发布"
  };
  let enrichedInput = null;
  let ingestedInput = null;
  const service = createService({
    ingestStateRepository: {
      loadContext: async () => ({
        entries: [existingEntry],
        drafts: [],
        sources: [],
        pipeline: []
      }),
      refreshContext: async (state) => state
    },
    createRepository: (state) => ({
      findCompanyEntryByNameOrAlias: ({ title }) => (
        state.entries.find((entry) => entry.title === title) || null
      )
    }),
    enrichMaterialWithPublicInfo: async (material) => {
      enrichedInput = material;
      return material;
    },
    ingestMaterial: async (_state, material) => {
      ingestedInput = material;
      return { skipped: true };
    }
  });

  const result = await service.ingestMaterials({
    companyName: "Biota",
    materials: [{ title: "Biota update", text: "" }]
  });

  assert.equal(result.ok, true);
  assert.equal(enrichedInput.existingEntry, existingEntry);
  assert.equal(ingestedInput.existingEntry, undefined);
});

test("ingest materials orchestration restores a model result saved before enrichment fails", async () => {
  let durableCheckpoint = {};
  let enrichmentCalls = 0;
  const service = createService({
    ingestStateRepository: {
      loadContext: async () => ({ entries: [], drafts: [], sources: [], pipeline: [] }),
      refreshContext: async (state) => state
    },
    enrichMaterialWithPublicInfo: async (material, _companyName, context) => {
      enrichmentCalls += 1;
      if (enrichmentCalls === 1) {
        await context.checkpoint({ companyModelResult_test: { stage: "response", value: "paid" } });
        throw new Error("process interrupted after model checkpoint");
      }
      assert.equal(context.checkpointData.companyModelResult_test.value, "paid");
      return material;
    },
    ingestMaterial: async () => ({ skipped: true })
  });
  const payload = {
    companyName: "恢复公司",
    materials: [{ title: "资料", text: "输入正文" }]
  };
  const createContext = () => ({
    checkpointData: structuredClone(durableCheckpoint),
    checkpoint: async (patch) => {
      durableCheckpoint = { ...durableCheckpoint, ...structuredClone(patch) };
      return { ok: true };
    }
  });

  await assert.rejects(service.ingestMaterials(payload, createContext()), /process interrupted/);
  assert.equal(enrichmentCalls, 1);
  const resumed = await service.ingestMaterials(payload, createContext());
  assert.equal(resumed.ok, true);
  assert.equal(enrichmentCalls, 2);
});

test("background industry research returns a refresh marker instead of full client state", async () => {
  let includeResponseState = null;
  const service = createService({
    industryResearchService: {
      researchIndustry: async (entryName) => ({
        title: `${entryName} 技术研究 Deep Research.md`,
        text: "# 摘要\n\n研究正文",
        entryName,
        entryType: "行业",
        researchTemplate: "technical",
        renderMode: "markdown",
        publicPages: [{ url: "https://example.com/evidence" }]
      })
    },
    ingestMarkdownEntry: async () => ({
      draft: { id: "draft_industry", title: "TileLang 技术研究" },
      autoApproval: {
        ok: true,
        entryId: "entry_industry",
        entryTitle: "TileLang 技术研究"
      }
    }),
    persistIngestResultsWithStaleRetry: async (payload) => {
      includeResponseState = payload.includeResponseState;
      return {
        state: payload.includeResponseState ? { entries: [{ id: "full_state" }] } : null,
        ingestResults: payload.ingestResults
      };
    }
  });

  const result = await service.ingestMaterials({
    background: true,
    entryName: "TileLang",
    entryType: "行业",
    researchTemplate: "technical",
    materials: []
  });

  assert.equal(result.ok, true);
  assert.equal(includeResponseState, false);
  assert.equal(result.state, null);
  assert.equal(result.stateRefreshRequired, true);
  assert.equal(result.entryId, "entry_industry");
});

test("ingest response carries the final publication receipt from persistence", async () => {
  const publicationVersion = { ok: true, id: "version-committed", entryId: "merged-entry", versionNo: 4 };
  const service = createService({
    ingestMaterial: async () => ({ draft: { id: "draft-1", title: "测试公司" } }),
    persistIngestResultsWithStaleRetry: async ({ state, ingestResults }) => ({ state, ingestResults: ingestResults.map(result => ({
      ...result, autoApproval: { ok: true, entryId: "merged-entry", publicationVersion }
    })) })
  });
  const result = await service.ingestMaterials({ entryType: "公司", companyName: "测试公司", materials: [{ title: "资料", text: "公司资料" }] });
  assert.equal(result.entryId, "merged-entry");
  assert.deepEqual(result.publicationVersion, publicationVersion);
});
