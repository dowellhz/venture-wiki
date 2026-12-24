const test = require("node:test");
const assert = require("node:assert/strict");
const { createIngestService } = require("../ingest/ingest-service.js");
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

function buildTestIndustryReport() {
  return [
    "# 摘要",
    "具身智能行业摘要。",
    "# 行业定义",
    "行业定义正文。",
    "# 行业规模",
    "行业规模正文。",
    "# 产业链结构",
    "产业链结构正文。",
    "# 主要玩家",
    "主要玩家正文。",
    "# 市场趋势",
    "市场趋势正文。",
    "# 技术变化",
    "技术变化正文。",
    "# 政策环境",
    "政策环境正文。",
    "# 投资机会",
    "投资机会正文。",
    "# 风险因素",
    "风险因素正文。",
    "# 参考来源",
    "https://example.com/report",
    "",
    "补充说明：本报告用于测试行业 Deep Research 入库链路。".repeat(80)
  ].join("\n\n");
}

test("industry ingest uses deep research material when only entry name is provided", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const auditEvents = [];
  let researchContext = null;
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    crawlerService: {},
    researchAgentService: {},
    industryResearchService: {
      researchIndustry: async (entryName, context) => {
        researchContext = context;
        return ({
        title: `${entryName} 行业 Deep Research.md`,
        text: [
          "# 摘要",
          "具身智能行业摘要。",
          "# 行业定义",
          "## 学术定义",
          "行业定义正文。",
          "# 行业规模",
          "行业规模正文。",
          "# 产业链结构",
          "产业链结构正文。",
          "# 主要玩家",
          "主要玩家正文。",
          "# 市场趋势",
          "市场趋势正文。",
          "# 技术变化",
          "技术变化正文。",
          "# 政策环境",
          "政策环境正文。",
          "# 投资机会",
          "投资机会正文。",
          "# 风险因素",
          "风险因素正文。",
          "# 参考来源",
          "https://example.com/report",
          "",
          "补充说明：本报告用于测试行业 Deep Research 入库链路。".repeat(80)
        ].join("\n\n"),
        path: "open-deep-research://industry/%E5%85%B7%E8%BA%AB%E6%99%BA%E8%83%BD",
        sourceType: "Open Deep Research",
        channel: "行业 Deep Research",
        entryName,
        entryType: "行业",
        renderMode: "markdown",
        researchTemplate: "technical",
        publicPages: [{ title: "行业报告", url: "https://example.com/report", rawText: "行业报告" }],
        researchPlan: { engine: "open_deep_research", threadId: "thread_1", template: "technical", renderMode: "markdown" },
        sourcePriority: "deep-research"
      });
      }
    },
    modelAnalysisService: {},
    materialArchive: {
      archiveMaterial: async () => "/tmp/archive"
    },
    autoApproveDraft: async ({ state: currentState, draftId }) => {
      const draft = currentState.drafts.find((item) => item.id === draftId);
      assert(draft);
      const entry = {
        id: "entry_industry_test",
        title: draft.title,
        type: draft.type,
        status: "已发布",
        summary: draft.summary,
        companyIntro: draft.companyIntro,
        sections: draft.sections,
        renderMode: draft.renderMode,
        researchTemplate: draft.researchTemplate,
        researchPlan: draft.researchPlan,
        sourceIds: draft.sourceIds || []
      };
      currentState.entries.unshift(entry);
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      return { ok: true, entryId: entry.id, entryTitle: entry.title, state: currentState };
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_industry_test`,
    now: () => "2026/6/24 12:00:00",
    normalizer
  });

  const result = await service.ingestMaterials({
    entryType: "行业",
    entryName: "具身智能",
    researchRequirements: "参考来源必须给出 URL\n没有 URL 的资料写入待核验参考",
    uploader: "测试用户",
    channel: "网页上传"
  });

  assert.equal(result.ok, true);
  assert.equal(state.sources.length, 1);
  assert.equal(state.drafts.length, 0);
  assert.equal(state.entries.length, 1);
  assert.equal(state.sources[0].type, "Open Deep Research");
  assert.equal(state.sources[0].sourcePriority, "deep-research");
  assert.equal(state.sources[0].renderMode, "markdown");
  assert.equal(state.sources[0].researchTemplate, "technical");
  assert.equal(state.sources[0].researchPlan.threadId, "thread_1");
  assert.equal(researchContext.researchRequirements, "参考来源必须给出 URL\n没有 URL 的资料写入待核验参考");
  assert.equal(state.entries[0].title, "具身智能");
  assert.equal(state.entries[0].type, "行业");
  assert.equal(state.entries[0].renderMode, "markdown");
  assert.equal(state.entries[0].researchTemplate, "technical");
  assert.match(state.entries[0].companyIntro, /^# 摘要/);
  assert.match(state.entries[0].sections.行业定义, /## 学术定义/);
  assert.match(state.entries[0].sections.行业定义, /行业定义正文。/);
  assert.equal(state.entries[0].sections.投资机会, "投资机会正文。");
  assert.equal(result.autoApproved, true);
  assert.equal(result.entryId, "entry_industry_test");
  assert.equal(auditEvents.at(-1).type, "materials.ingest");
});

test("industry ingest always uses deep research instead of uploaded markdown", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  let counter = 0;
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async () => {},
    crawlerService: {},
    researchAgentService: {},
    industryResearchService: {
      isEnabled: () => true,
      researchIndustry: async (entryName) => ({
        title: `${entryName} 行业 Deep Research.md`,
        text: buildTestIndustryReport(),
        path: "open-deep-research://industry/%E5%85%B7%E8%BA%AB%E6%99%BA%E8%83%BD",
        sourceType: "Open Deep Research",
        channel: "行业 Deep Research",
        entryName,
        entryType: "行业",
        publicPages: [{ title: "行业报告", url: "https://example.com/report", rawText: "行业报告" }],
        researchPlan: { engine: "open_deep_research", threadId: "thread_2" },
        sourcePriority: "deep-research"
      })
    },
    modelAnalysisService: {},
    materialArchive: {
      archiveMaterial: async () => "/tmp/archive"
    },
    autoApproveDraft: async ({ state: currentState, draftId }) => {
      const draft = currentState.drafts.find((item) => item.id === draftId);
      assert(draft);
      const entry = {
        id: `entry_${counter += 1}`,
        title: draft.title,
        type: draft.type,
        status: "已发布",
        summary: draft.summary,
        sections: draft.sections,
        sourceIds: draft.sourceIds || []
      };
      currentState.entries.unshift(entry);
      currentState.drafts = currentState.drafts.filter((item) => item.id !== draftId);
      return { ok: true, entryId: entry.id, entryTitle: entry.title, state: currentState };
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_hybrid_${counter += 1}`,
    now: () => "2026/6/24 12:00:00",
    normalizer
  });

  const result = await service.ingestMaterials({
    entryType: "行业",
    entryName: "具身智能",
    materials: [{
      title: "上传行业报告.md",
      text: "# 行业定义\n\n上传资料定义。\n\n# 行业规模\n\n上传资料规模。",
      path: "browser-local://上传行业报告.md",
      entryType: "行业",
      entryName: "具身智能"
    }],
    uploader: "测试用户",
    channel: "网页上传"
  });

  assert.equal(result.ok, true);
  assert.equal(state.sources.length, 1);
  assert.equal(state.drafts.length, 0);
  assert.equal(state.entries.length, 1);
  assert(state.sources.some((source) => source.type === "Open Deep Research"));
  assert(state.entries.some((entry) => entry.sections.行业定义 === "行业定义正文。"));
  assert.equal(result.autoApproved, true);
  assert(!state.sources.some((source) => source.title === "上传行业报告.md"));
});

test("industry ingest preserves a blocked research report and does not auto approve it", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  let autoApproveCalls = 0;
  const progress = [];
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async () => {},
    crawlerService: {},
    researchAgentService: {},
    industryResearchService: {
      researchIndustry: async (entryName) => ({
        title: `${entryName} 技术研究 Deep Research.md`,
        text: buildTestIndustryReport(),
        path: `open-deep-research://industry/technical/${encodeURIComponent(entryName)}`,
        sourceType: "Open Deep Research",
        channel: "行业 Deep Research",
        entryName,
        entryType: "行业",
        renderMode: "markdown",
        researchTemplate: "technical",
        publicPages: [],
        autoPublishEligible: false,
        requiresHumanReview: true,
        researchPlan: {
          engine: "open_deep_research",
          template: "technical",
          renderMode: "markdown",
          qualityProfile: "layout_repair",
          autoPublishEligible: false,
          blockingReasons: ["未抓取到可核验来源"]
        },
        sourcePriority: "deep-research"
      })
    },
    modelAnalysisService: {},
    materialArchive: {
      archiveMaterial: async () => "/tmp/archive"
    },
    autoApproveDraft: async () => {
      autoApproveCalls += 1;
      return { ok: true };
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (prefix) => `${prefix}_blocked_industry`,
    now: () => "2026/7/26 16:00:00",
    normalizer
  });

  const result = await service.ingestMaterials({
    entryType: "行业",
    entryName: "AI 生产时代的 Token 效率",
    uploader: "测试用户",
    channel: "网页上传"
  }, {
    reportProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(result.autoApproved, false);
  assert.equal(autoApproveCalls, 0);
  assert.equal(state.entries.length, 0);
  assert.equal(state.drafts.length, 1);
  assert.equal(state.drafts[0].status, "blocked");
  assert.equal(state.sources.length, 1);
  assert.match(state.drafts[0].companyIntro, /# 摘要/);
  assert.deepEqual(state.drafts[0].researchPlan.blockingReasons, ["未抓取到可核验来源"]);
  assert.ok(progress.some((event) => /可见草稿/.test(event.message || "")));
});
