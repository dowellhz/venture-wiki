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

test("regeneration uses QA extraction evidence for prospectus sources", async () => {
  const normalizer = createNormalizer();
  let capturedMaterialText = "";
  let qaCalls = 0;
  let state = {
    entries: [{
      id: "entry1",
      title: "测试机器人",
      type: "公司",
      status: "已发布",
      summary: "测试机器人正在推进 IPO。",
      companyIntro: "测试机器人是一家机器人公司。",
      sections: { 公司简介: "测试机器人是一家机器人公司。" },
      sourceIds: ["src1"]
    }],
    sources: [{
      id: "src1",
      title: "测试机器人招股说明书.pdf",
      type: "上传文件",
      parsedText: "测试机器人招股说明书 首次公开发行股票 本次发行 拟上市证券交易所 科创板 营业收入 毛利率 研发费用 前五大客户 前五大供应商 风险因素".repeat(20),
      publicPages: [],
      usedBy: ["entry1"]
    }],
    drafts: [],
    pipeline: []
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {
      analyzeMaterial: async (material) => {
        capturedMaterialText = material.text;
        return {
          title: "测试机器人",
          type: "公司",
          summary: "测试机器人正在推进 IPO。",
          companyIntro: "测试机器人是一家机器人公司。",
          sections: { 公司简介: "测试机器人是一家机器人公司。" },
          confidence: "0.8"
        };
      }
    },
    qaService: {
      answerQuestion: async () => {
        qaCalls += 1;
        return { ok: true, answer: "QA 提取：本次 IPO 募投项目包括机器人研发，财务指标包括营业收入和毛利率。 [C1]", citations: [{ id: "C1" }] };
      }
    },
    minParsedTextLength: 20,
    id: (prefix) => prefix + "1",
    now: () => "2026-06-16T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: (_type, analysis) => analysis.sections || {},
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });

  const result = await service.regenerateEntryDraft({ entryId: "entry1", autoApprove: false });

  assert.equal(result.ok, true);
  assert.equal(qaCalls, 6);
  assert.match(capturedMaterialText, /QA栏目证据/);
  assert.match(capturedMaterialText, /QA 提取：本次 IPO 募投项目/);
});

test("regeneration keeps summary and company intro from template dumps", async () => {
  const normalizer = createNormalizer();
  let state = {
    entries: [{
      id: "entry1",
      title: "模板污染科技",
      type: "公司",
      status: "已发布",
      summary: "模板污染科技是一家企业级软件服务商。",
      companyIntro: "模板污染科技是一家企业级软件服务商。",
      sections: { 公司简介: "模板污染科技是一家企业级软件服务商。" },
      sourceIds: ["src1"],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "模板污染科技资料",
      type: "上传文件",
      parsedText: "模板污染科技提供企业级软件服务，核心业务覆盖数据平台和智能运维。".repeat(20),
      publicPages: [],
      usedBy: ["entry1"]
    }],
    drafts: [],
    pipeline: []
  };
  const templateDump = [
    "2. 公司基本信息",
    "公司名称：模板污染科技有限公司",
    "成立时间：2018年",
    "所属行业：企业服务",
    "公司阶段：B轮",
    "",
    "3. 创始团队",
    "创始人拥有多年企业软件经验。",
    "",
    "5. 产品与服务",
    "核心产品包括数据平台和智能运维平台。"
  ].join("\n");
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {
      analyzeMaterial: async () => ({
        title: "模板污染科技",
        type: "公司",
        summary: templateDump,
        companyIntro: templateDump,
        companyIntroData: {
          basicInfo: { 公司名称: "模板污染科技有限公司", CEO: "李四" }
        },
        sections: {
          公司简介: "早期研发团队大多来自业内顶级IT公司。",
          核心业务: "模板污染科技提供企业级软件服务，核心业务覆盖数据平台和智能运维。"
        },
        confidence: "0.8"
      })
    },
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-16T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: (_type, analysis) => analysis.sections || {},
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });

  const result = await service.regenerateEntryDraft({ entryId: "entry1", autoApprove: true, actor: "测试" });

  assert.equal(result.ok, true);
  assert.equal(state.entries[0].summary, "模板污染科技是一家企业级软件服务商。");
  assert.equal(state.entries[0].companyIntro, "模板污染科技是一家企业级软件服务商。");
  assert.equal(Boolean(state.entries[0].companyIntroData?.basicInfo), true);
  assert.equal(state.entries[0].sections.公司简介, "模板污染科技是一家企业级软件服务商。");
  assert.doesNotMatch(state.entries[0].summary, /公司基本信息|创始团队/);
  assert.doesNotMatch(state.entries[0].companyIntro, /公司基本信息|创始团队/);
});

test("regeneration records coverage audit after auto approval", async () => {
  const normalizer = createNormalizer();
  const audits = [];
  let state = {
    entries: [{
      id: "entry1",
      title: "测试物流",
      type: "公司",
      status: "已发布",
      summary: "测试物流提供跨境物流服务。",
      companyIntro: "测试物流提供跨境物流服务。",
      sections: { 公司简介: "测试物流提供跨境物流服务。" },
      sourceIds: ["src1"],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "测试物流行业研究.pdf",
      type: "上传文件",
      parsedText: "主要风险包括清关和税费透明度风险。竞争格局包括 DHL、FedEx 等国际综合物流巨头。主要客户包括跨境电商卖家和平台商家。",
      publicPages: [],
      usedBy: ["entry1"]
    }],
    drafts: [],
    pipeline: []
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    modelAnalysisService: {
      analyzeMaterial: async () => ({
        title: "测试物流",
        type: "公司",
        summary: "测试物流提供跨境物流服务。",
        companyIntro: "测试物流提供跨境物流服务。",
        sections: { 公司简介: "测试物流提供跨境物流服务。" },
        confidence: "0.8"
      })
    },
    minParsedTextLength: 20,
    id: (prefix) => prefix + "1",
    now: () => "2026-06-16T00:00:00.000Z",
    cleanText: normalizer.cleanText,
    cleanPublicPageText,
    isUsableSourcePage: () => true,
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: normalizer.ensureDetailedCompanyIntro,
    selectSectionsForAnalysis: (_type, analysis) => analysis.sections || {},
    syncCompanyIntroSection: (type, sections, companyIntro) => syncCompanyIntroSection(type, sections, companyIntro, normalizer),
    normalizeSections: normalizer.normalizeSections
  });

  const result = await service.regenerateEntryDraft({ entryId: "entry1", autoApprove: true, actor: "测试" });

  assert.equal(result.ok, true);
  const coverage = audits.find((item) => item.type === "entry.regenerate.coverage");
  assert.equal(Boolean(coverage), true);
  assert.deepEqual(coverage.detail.uploadSources, ["src1"]);
  assert(coverage.detail.missingSections.includes("风险与问题"));
  assert(coverage.detail.missingSections.includes("竞争对手"));
  const compare = audits.find((item) => item.type === "entry.regenerate.compare");
  assert.equal(Boolean(compare), true);
  assert.equal(result.compareReport.kind, "entry_regeneration_compare");
  assert.equal(result.compareReport.entryId, "entry1");
});
