const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryWorkflowService } = require("../entry/entry-workflow-service.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");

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

test("entry workflow approves a draft with injected mock collaborators", async () => {
  const calls = [];
  let state = {
    drafts: [{ id: "draft1", title: "测试公司", type: "公司", sections: {}, sourceIds: ["src1"] }],
    entries: [],
    sources: [{ id: "src1", text: "测试公司是一家企业服务公司。" }],
    pipeline: []
  };
  const repo = {
    findDraftById: (id) => state.drafts.find((draft) => draft.id === id) || null,
    findCompanyEntryByNameOrAlias: () => null,
    findEntryByTitleAndType: () => null,
    addEntry: (entry) => {
      calls.push(["addEntry", entry.id]);
      state.entries.push(entry);
    }
  };
  const entryWorkflowDependencies = {
    wikiRepository: () => repo,
    draftNormalizationService: () => ({}),
    entryContentNormalizer: () => ({}),
    mergePublishedCompanyAliases: () => [],
    companyEvidenceService: () => ({}),
    personCeoIngestService: () => ({ upsertCeoPersonsForCompany: async () => ({ ok: true }) }),
    enqueuePersonCeoEnrichmentJobs: async () => ({ ok: true }),
    wikiRepositoryV2: () => null,
    entryPostPublishHooks: () => ({}),
    draftEvidenceGuard: () => false,
    isStructuredCompanyIntro: () => true,
    buildCompanyIntroFromDraftSections: () => "",
    mergeDraftIntoExistingEntry: () => ({ decisions: [] }),
    approvalContentPreparationService: () => ({
      prepareApprovalContent: async () => ({
        normalizedDraft: state.drafts[0],
        renderMode: "sections",
        researchTemplate: "",
        title: "测试公司",
        type: "公司",
        summary: "企业服务公司",
        companyIntro: "测试公司是一家企业服务公司。",
        companyIntroData: {},
        sections: { 公司简介: "测试公司是一家企业服务公司。" },
        effectiveFormattedSections: { 公司简介: "测试公司是一家企业服务公司。" },
        draftSources: state.sources
      })
    }),
    publishedEntryBuilder: () => ({
      buildPublishedEntryFromDraft: ({ title, type, summary, sections }) => ({
        id: "entry1",
        title,
        type,
        summary,
        sections,
        status: "已发布",
        sourceIds: ["src1"]
      })
    }),
    approvalQualityGateService: () => ({ evaluateApprovalQualityGate: async () => ({}) }),
    approvalFinalizeService: () => ({
      finalizeApprovedDraft: async ({ entryId }) => {
        calls.push(["finalize", entryId]);
        return { ok: true, entryId, state };
      }
    }),
    traceApprovalSectionState: async () => calls.push(["trace"]),
    workflowSourceUtils: () => ({
      normalizeRegenerateSource: (source) => source,
      summarizeSourceText: (source) => source.text || "",
      cleanDraftSources: (sources) => sources,
      hasPendingUploadedFile: () => false,
      firstSourceUrl: () => "",
      detectCompanyMismatch: () => null
    }),
    workflowRepositoryCapabilities: () => ({
      canUseSourceRefRepository: () => false,
      canUseDraftRejectRepository: () => false,
      canUseDraftApprovalRepository: () => false,
      canUseRegenerationRepository: () => false,
      canUseEntryDeleteRepository: () => false,
      canUseAutoFixDraftRepository: () => false,
      readWorkflowResponseState: async () => state
    }),
    autoFixDraftService: () => ({ autoFixDraft: async () => ({ ok: true }) }),
    sourceRefActionService: () => ({
      removeEntrySourceRef: async () => ({ ok: true }),
      ignoreEntrySourceWarning: async () => ({ ok: true })
    }),
    deleteActionService: () => ({ deleteEntry: async () => ({ ok: true }) }),
    rejectDraftActionService: () => ({ rejectDraft: async () => ({ ok: true }) }),
    draftApprovalRepositoryService: () => ({ approveDraftWithRepository: async () => ({ ok: true }) }),
    companySummaryGuard: () => ({
      buildSafeRegenerationSummary: () => "",
      isUsableGeneratedSummary: () => true,
      looksLikeCompanyIntroTemplateDump: () => false,
      buildSafeCompanySummarySection: () => "",
      looksLikeCompanyOneLineIntro: () => false,
      firstUsefulSentence: (text) => text,
      firstUsefulCompanyIntroSentence: (text) => text,
      sanitizePublishedCompanySummary: (text) => text
    }),
    companyIntroRestoreService: () => ({
      sanitizePublishedCompanyIntroAfterRegeneration: (text) => text,
      restoreMergedCompanyIntro: () => {}
    }),
    fieldSupplementService: () => ({ maybeSupplementLowQualityFields: async () => ({}) }),
    regenerationEvidenceService: () => ({
      buildQaExtractionEvidence: async () => "",
      appendRegenerationCoverageAudit: async () => {}
    }),
    regenerationDraftBuilder: () => ({ buildRegenerationDraftData: () => ({}) }),
    regenerationDraftQueueService: () => ({ queueRegenerationDraft: async () => ({}) }),
    regenerationAutoApprovalService: () => ({ maybeAutoApproveRegenerationDraft: async () => ({}) }),
    regenerationCompareService: () => ({ buildAndAuditRegenerationCompare: async () => ({ entryId: "entry1", compareReport: {} }) }),
    regenerationMaterialBuilder: () => ({
      buildRegenerationMaterial: () => ({}),
      updateRegenerationMaterialSources: (material) => material
    }),
    buildCurrentEntrySource: () => ({ id: "current", text: "" }),
    regenerationSourceHydrationService: () => ({
      mergeClientRegenerateSources: () => {},
      resolvePendingUploadedSources: async () => {},
      hydrateManualUrlSources: async () => {}
    }),
    regenerationPersistenceService: () => ({
      readRegenerationState: async () => state,
      persistRegenerationState: async () => ({ state, autoApproved: false })
    })
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async (type) => calls.push(["audit", type]),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-07-03T00:00:00.000Z",
    cleanText: (text) => String(text || ""),
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => String(text || ""),
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    entryWorkflowDependencies
  });

  const result = await service.approveDraft({ draftId: "draft1", reviewer: "tester" });

  assert.equal(result.ok, true);
  assert.equal(result.entryId, "entry1");
  assert.deepEqual(state.entries.map((entry) => entry.id), ["entry1"]);
  assert.deepEqual(calls, [
    ["audit", "draft.approve.full_state_write"],
    ["trace"],
    ["addEntry", "entry1"],
    ["trace"],
    ["finalize", "entry1"]
  ]);
});

test("approveDraft preserves structured industry sections", async () => {
  const normalizer = createNormalizer();
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "世界模型研究 行业 Deep Research.md",
      type: "Open Deep Research",
      parsedText: "世界模型研究报告正文，包含行业定义、规模、玩家、趋势、技术变化、政策环境、投资机会和风险因素。".repeat(8),
      publicPages: [{ url: "https://example.com/report", rawText: "行业报告正文，包含公开可核验来源。".repeat(8) }],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "世界模型研究",
      type: "行业",
      summary: "世界模型行业摘要。",
      companyIntro: "# 摘要\n\n世界模型行业摘要。\n\n# 行业定义\n\n行业定义正文。\n\n# 投资机会\n\n投资机会正文。",
      renderMode: "markdown",
      researchTemplate: "industry_overview",
      researchPlan: { engine: "open_deep_research", template: "industry_overview", renderMode: "markdown" },
      sourceType: "Open Deep Research",
      channel: "行业 Deep Research",
      publicPages: [{ title: "来源", url: "https://example.com/report" }],
      data: { contentType: "industry_report" },
      sections: {
        行业定义: "行业定义正文。",
        行业规模: "行业规模正文。",
        产业链结构: "产业链正文。",
        主要玩家: "主要玩家正文。",
        市场趋势: "市场趋势正文。",
        技术变化: "技术变化正文。",
        政策环境: "政策环境正文。",
        投资机会: "投资机会正文。",
        风险因素: "风险因素正文。"
      },
      sourceIds: ["src1"],
      tags: ["行业", "Open Deep Research"],
      confidence: "原文入库",
      createdAt: "2026-06-24T00:00:00.000Z"
    }],
    pipeline: []
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-24T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.equal(state.drafts.length, 0);
  assert.equal(state.entries[0].type, "行业");
  assert.equal(state.entries[0].renderMode, "markdown");
  assert.equal(state.entries[0].researchTemplate, "industry_overview");
  assert.equal(state.entries[0].sourceType, "Open Deep Research");
  assert.equal(state.entries[0].channel, "行业 Deep Research");
  assert.equal(state.entries[0].publicPages[0].url, "https://example.com/report");
  assert.equal(state.entries[0].data.contentType, "industry_report");
  assert.equal(state.entries[0].sections.行业定义, "行业定义正文。");
  assert.equal(state.entries[0].sections.投资机会, "投资机会正文。");
  assert.equal(state.entries[0].companyIntro.includes("# 行业定义"), true);
});

test("approveDraft stores company field evidence on published entry", async () => {
  const normalizer = createNormalizer();
  const savedEvidence = [{
    fieldKey: "sections.产品服务",
    fieldLabel: "产品服务",
    status: "verified",
    sources: [{ sourceId: "src1", quote: "证据" }]
  }];
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "证据来源",
      type: "员工上传资料",
      parsedText: "测试公司是一家企业服务公司，提供产品服务。".repeat(8),
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "测试公司",
      type: "公司",
      summary: "测试公司是一家企业服务公司。",
      companyIntro: "测试公司是一家企业服务公司。",
      sections: { 产品服务: "提供产品服务。" },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-24T00:00:00.000Z"
    }],
    pipeline: []
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-24T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections,
    companyEvidenceService: {
      buildFieldEvidence: () => savedEvidence
    }
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: false, bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.deepEqual(state.entries[0].fieldEvidence, savedEvidence);
  assert.equal(state.entries[0].claims.length, 1);
  assert.equal(state.entries[0].claims[0].fieldKey, savedEvidence[0].fieldKey);
  assert.equal(state.entries[0].claims[0].sourceRefs[0].sourceId, "src1");
});
