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


test("ingestMaterials validates required fields before reading state", async () => {
  const service = createIngestService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {},
    appendAuditEvent: async () => {},
    crawlerService: {},
    modelAnalysisService: {},
    sourceContentStore: {},
    materialArchive: {},
    openDeepResearchClient: {},
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_test`,
    now: () => "2026-06-14T00:00:00.000Z",
    normalizer: createNormalizer()
  });

  const result = await service.ingestMaterials({ entryType: "公司", companyName: "" });

  assert.equal(result.ok, false);
  assert.match(result.error, /公司名称不能为空/);
  assert.equal(result.state, null);
});

function createResearchCompanyFixture({ fetchedText = true, enqueuePersistedJob = null } = {}) {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const fetchedUrls = [];
  const audits = [];
  const queued = [];
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    crawlerService: {
      fetchPublicPage: async (url) => {
        fetchedUrls.push(url);
        return fetchedText && !url.includes("empty")
          ? { url, title: `Page ${fetchedUrls.length}`, text: "Acme是一家提供企业软件解决方案的公司。" }
          : { url, title: "Empty", text: "" };
      },
      fetchCompanyPublicInfo: async () => ({ urls: [], pages: [], text: "" }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: { enrichCompanyMaterial: async () => ({ plan: { rounds: 0 }, urls: [], pages: [], text: "" }) },
    modelAnalysisService: {
      analyzeMaterial: async (material) => normalizeAnalysisResult({
        ...analyzeMaterialLocally(material, deps),
        engine: "local"
      }, deps)
    },
    materialArchive: { archiveMaterial: async () => "/tmp/research-company" },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_research`,
    now: () => "2026-07-14T00:00:00.000Z",
    normalizer,
    autoApproveDraft: async ({ state: currentState, draftId }) => {
      const draft = currentState.drafts.find((item) => item.id === draftId);
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      currentState.entries.push({ ...draft, id: "entry_research", status: "已发布" });
      return { ok: true, entryId: "entry_research", state: currentState };
    },
    enqueuePersistedJob: enqueuePersistedJob || (async (job) => queued.push(job))
  });
  return { service, state, fetchedUrls, audits, queued };
}

test("researchCompany validates names, caps URLs and publishes fetched research", async () => {
  const fixture = createResearchCompanyFixture();
  assert.match((await fixture.service.researchCompany({ companyName: " " })).error, /公司名称不能为空/);
  const result = await fixture.service.researchCompany({
    companyName: " Acme ",
    urls: [" https://one.test ", "", "https://empty.test", "https://two.test", "https://three.test", "https://four.test", "https://ignored.test"],
    actor: "researcher"
  });
  assert.equal(result.ok, true);
  assert.equal(result.entryId, "entry_research");
  assert.equal(result.autoApproved, true);
  assert.equal(result.fetchedSources.length, 4);
  assert.equal(fixture.fetchedUrls.length, 5);
  assert.equal(fixture.state.entries[0].title, "Acme");
  assert.equal(fixture.audits.some(({ type }) => type === "company.research"), true);
});

test("researchCompany creates an AI public-profile material when no page is usable", async () => {
  const fixture = createResearchCompanyFixture({ fetchedText: false });
  const result = await fixture.service.researchCompany({ companyName: "Fallback Co", urls: "invalid" });
  assert.equal(result.ok, true);
  assert.equal(result.fetchedSources.length, 0);
  assert.equal(fixture.state.entries[0].title, "Fallback Co");
  assert.equal(fixture.audits.find(({ type }) => type === "company.research").detail.mode, "ai-public-profile");
});

test("ingestMaterials stores uploaded text before public and research text", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const auditEvents = [];
  const archived = [];
  const savedEvidence = [{ fieldKey: "summary", fieldLabel: "摘要", status: "verified", sources: [{ sourceId: "src_test" }] }];
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({
        urls: ["https://example.com/public"],
        pages: [{ url: "https://example.com/public", title: "公开资料", rawText: "公开资料正文：测试公司公开发布了面向企业客户的人工智能产品信息。" }],
        text: "[S1] 公开资料\n测试公司公开产品信息。"
      }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: {
      enrichCompanyMaterial: async () => ({
        plan: { rounds: 1, gaps: [], queries: [] },
        urls: ["https://example.com/research"],
        pages: [{ url: "https://example.com/research", title: "补充资料", rawText: "补充资料正文：测试公司继续提供面向企业客户的人工智能产品服务。" }],
        text: "[R1] 补充资料\n补充资料正文。"
      })
    },
    modelAnalysisService: {
      classifyCompanySourcePages: async (_company, pages) => pages.map((_page, index) => ({
        index,
        sameEntity: true,
        confidence: 0.99,
        reason: "测试夹具确认属于目标公司",
        evidenceQuote: String(_page.rawText || _page.rawMarkdown || "").slice(0, 80)
      })),
      analyzeMaterial: async (material) => normalizeAnalysisResult({
        ...analyzeMaterialLocally(material, deps),
        engine: "local"
      }, deps)
    },
    entityExtractionService: {
      extractEntities: async () => [{ text: "测试公司", label: "company", score: 0.98 }]
    },
    materialArchive: {
      archiveMaterial: async (payload) => {
        archived.push(payload);
        return "/tmp/archive";
      }
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_test_${Math.random().toString(36).slice(2, 6)}`,
    now: () => "2026/6/14 16:00:00",
    normalizer,
    companyEvidenceService: {
      buildFieldEvidence: () => savedEvidence
    }
  });

  const result = await service.ingestMaterials({
    companyName: "测试公司",
    materials: [{ title: "测试资料.md", text: "测试公司是一家 AI 企业，上传资料正文最高可信。", path: "browser-local://测试资料.md" }],
    uploader: "测试用户",
    channel: "测试上传"
  });

  assert.equal(result.ok, true);
  assert.equal(state.sources.length, 1);
  assert.equal(state.drafts.length, 1);
  assert.deepEqual(state.drafts[0].fieldEvidence, savedEvidence);
  assert.equal(state.drafts[0].claims.length, 1);
  assert.equal(state.drafts[0].claims[0].claimType, "company_field");
  assert.equal(state.drafts[0].claims[0].sourceRefs[0].sourceId, "src_test");
  assert.equal(state.drafts[0].claimSummary.total, 1);
  assert.equal(state.drafts[0].claimSummary.withSources, 1);
  assert.equal(state.pipeline.length, 1);
  assert.equal(state.sources[0].sourcePriority, "upload-first");
  assert.match(state.sources[0].parsedText, /上传资料正文最高可信/);
  assert.match(state.sources[0].parsedText, /公开资料/);
  assert.match(state.sources[0].parsedText, /补充资料/);
  assert.equal(state.sources[0].researchPlan.engine, "company_deep_research");
  assert.equal(state.sources[0].researchPlan.supplemental.rounds, 1);
  assert.deepEqual(state.sources[0].extractedEntities, [{ text: "测试公司", label: "company", score: 0.98 }]);
  assert.equal(archived.length, 1);
  assert.equal(auditEvents.at(-1).type, "materials.ingest");
});

test("ingestMaterials keeps public-only weak evidence as review draft", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  let autoApproveCalls = 0;
  const auditEvents = [];
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({
        urls: [],
        pages: [{ url: "https://example.com/search", title: "搜索结果", searchSummary: "只有搜索摘要" }],
        text: ""
      }),
      buildSearchSummaryMaterialText: () => "搜索摘要：测试公司可能从事 AI。"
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
    autoApproveDraft: async () => {
      autoApproveCalls += 1;
      return { ok: true, entryId: "entry_should_not_publish" };
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 80,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_weak_${Math.random().toString(36).slice(2, 6)}`,
    now: () => "2026/6/28 10:00:00",
    normalizer
  });

  const result = await service.ingestMaterials({
    companyName: "弱证据公司",
    materials: [],
    uploader: "测试用户",
    channel: "网页上传"
  });

  assert.equal(result.ok, true);
  assert.equal(result.autoApproved, false);
  assert.equal(result.entryId, "");
  assert.equal(autoApproveCalls, 0);
  assert.equal(state.drafts.length, 1);
  assert.equal(state.sources.length, 1);
  assert.ok(auditEvents.some((event) => event.type === "ingest.publish_policy.review_required"));
});

test("ingestMaterials marks auto-approved same-title company as updated existing", async () => {
  const state = createState();
  state.entries.push({
    id: "entry_existing",
    title: "Analemma",
    type: "公司",
    status: "已发布",
    summary: "旧摘要",
    sections: {}
  });
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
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
    autoApproveDraft: async ({ state: currentState, draftId }) => {
      const draft = currentState.drafts.find((item) => item.id === draftId);
      const existing = currentState.entries.find((entry) => entry.id === "entry_existing");
      existing.summary = draft.summary;
      existing.updatedAt = "2026-06-27T00:00:00.000Z";
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      return { ok: true, entryId: existing.id, entryTitle: existing.title, state: currentState };
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_existing`,
    now: () => "2026/6/27 08:00:00",
    normalizer
  });

  const result = await service.ingestMaterials({
    companyName: "Analemma",
    materials: [{ title: "Analemma 更新资料", text: "Analemma 是一家 AI 科研公司。", path: "browser-local://analemma.md" }],
    uploader: "测试用户",
    channel: "测试上传"
  });

  assert.equal(result.ok, true);
  assert.equal(result.entryId, "entry_existing");
  assert.equal(result.updatedExisting, true);
});
