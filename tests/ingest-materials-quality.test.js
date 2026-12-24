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


test("industry name-only ingest fails fast when deep research is disabled", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async () => {},
    crawlerService: {},
    researchAgentService: {},
    industryResearchService: {
      isEnabled: () => false,
      researchIndustry: async () => {
        throw new Error("Open Deep Research 未启用，无法自动研究行业条目");
      }
    },
    modelAnalysisService: {},
    materialArchive: {
      archiveMaterial: async () => "/tmp/archive"
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_industry_disabled`,
    now: () => "2026/6/24 12:00:00",
    normalizer
  });

  await assert.rejects(() => service.ingestMaterials({
    entryType: "行业",
    entryName: "世界模型研究",
    uploader: "测试用户",
    channel: "网页上传"
  }), /Open Deep Research 未启用/);
  assert.equal(state.sources.length, 0);
  assert.equal(state.drafts.length, 0);
});

test("non-company ingest parses staged uploads and polishes markdown body", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  let extractedPayload = null;
  let polishPayload = null;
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
      analyzeMaterial: async () => { throw new Error("company analysis should not run"); },
      polishMarkdownEntry: async (payload) => {
        polishPayload = payload;
        return "# 张三人物资料\n\n这是整理后的人物资料正文。";
      }
    },
    documentExtractionService: {
      extractFile: async (payload) => {
        extractedPayload = payload;
        return {
          ok: true,
          markdown: "PDF 解析出的人物资料正文，包含履历、任职经历和公开活动。",
          engine: "test-pdf",
          stagedPath: payload.stagedPath
        };
      }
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

  const result = await service.ingestMaterials({
    entryType: "人物",
    entryName: "张三",
    materials: [{
      title: "张三人物资料.pdf",
      text: "",
      stagedPath: "/tmp/张三人物资料.pdf",
      mime: "application/pdf",
      size: 1024,
      path: "browser-local://张三人物资料.pdf"
    }],
    uploader: "测试用户",
    channel: "网页上传"
  });

  assert.equal(result.ok, true);
  assert.equal(extractedPayload.stagedPath, "/tmp/张三人物资料.pdf");
  assert.match(polishPayload.markdown, /PDF 解析出的人物资料正文/);
  assert.equal(state.entries.length, 0);
  assert.equal(state.drafts.length, 1);
  assert.equal(state.drafts[0].type, "人物");
  assert.deepEqual(Object.keys(state.drafts[0].sections), ["正文"]);
  assert.match(state.drafts[0].companyIntro, /整理后的人物资料正文/);
  assert.match(state.drafts[0].sections.正文, /整理后的人物资料正文/);
  assert.doesNotMatch(state.drafts[0].companyIntro, /^张三人物资料\.pdf$/);
});

test("ingestMaterials resolves US radar approval quality profile", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  let capturedQualityProfile = "";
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
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_us_profile`,
    now: () => "2026/7/3 12:00:00",
    normalizer,
    autoApproveDraft: async ({ state: currentState, draftId, qualityProfile }) => {
      capturedQualityProfile = qualityProfile;
      const draft = currentState.drafts.find((item) => item.id === draftId);
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      currentState.entries.push({ ...draft, id: "entry_us_profile", status: "已发布" });
      return { ok: true, entryId: "entry_us_profile", state: currentState };
    }
  });

  const result = await service.ingestMaterials({
    companyName: "Omen AI",
    materials: [{
      title: "Omen AI funding.md",
      text: "Omen AI is a US company that monitors chip coolant and raised a Series A financing round.",
      sourceType: "US公司雷达"
    }],
    uploader: "US雷达后台",
    channel: "US雷达",
    jobOrigin: "us_company_radar"
  });

  assert.equal(result.ok, true);
  assert.equal(capturedQualityProfile, "us_company_radar");
});
