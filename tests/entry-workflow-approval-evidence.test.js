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
for (const ceoAvailable of [true, false]) test(`approveDraft preserves automatic publication with weak evidence and CEO model available=${ceoAvailable}`, async () => {
  const normalizer = createNormalizer();
  const companyIntro = [
    "1. 一句话简介",
    "测试公司是一家企业服务公司，面向企业客户提供知识管理、资料检索和自动化研究工具。",
    "",
    "2. 公司基本信息",
    "公司名称：测试公司；成立时间：2024年；总部地址：上海。",
    "",
    "3. 创始团队",
    "创始人兼CEO张三毕业于清华大学，曾任某云厂商知识平台负责人。",
    "",
    "5. 产品与服务",
    "核心产品包括企业知识库、资料入库流水线和行业研究工作台，服务企业内部研究、投融资和战略分析场景。"
  ].join("\n");
  let state = {
    entries: [],
    sources: [{
      id: "src1",
      title: "证据来源",
      type: "员工上传资料",
      parsedText: `${companyIntro}\n测试公司是一家企业知识库公司，创始人张三毕业于清华大学。`,
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "测试公司",
      type: "公司",
      summary: "测试公司是一家企业知识库公司。",
      companyIntro,
      companyIntroData: {
        oneLine: { content: "测试公司是一家企业服务公司，面向企业客户提供知识管理、资料检索和自动化研究工具。" },
        basicInfo: { 公司名称: "测试公司", CEO: "张三", 成立时间: "2024年", 总部地址: "上海" },
        foundingTeam: { content: "创始人兼CEO张三毕业于清华大学，曾任某云厂商知识平台负责人。" },
        products: { content: "核心产品包括企业知识库、资料入库流水线和行业研究工作台。" }
      },
      sections: {
        CEO: "张三，创始人兼CEO，毕业于清华大学，曾任某云厂商负责人。"
      },
      fieldEvidence: [{
        fieldLabel: "CEO",
        status: "weak"
      }],
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-24T00:00:00.000Z"
    }],
    pipeline: []
  };
  const audits = [];
  const enqueuedJobs = [];
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async (type, payload) => audits.push({ type, payload }),
    modelAnalysisService: ceoAvailable ? { extractCompanyCeoNames: async () => ["张三"] } : {},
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
    syncCompanyIntroSection: (type, sections, intro) => syncCompanyIntroSection(type, sections, intro, normalizer),
    normalizeSections: normalizer.normalizeSections,
    enqueuePersistedJob: async (jobId, metadata) => {
      enqueuedJobs.push({ jobId, metadata });
      return { ok: true, status: "queued" };
    }
  });

  const result = await service.approveDraft({ draftId: "draft1", autoApproved: true });

  assert.equal(result.ok, true);
  assert.equal(state.entries.filter((entry) => entry.type === "公司").length, 1);
  assert.equal(state.entries.some((entry) => entry.type === "人物" && entry.title === "张三" && entry.status === "已发布"), ceoAvailable);
  assert.equal(enqueuedJobs.length, ceoAvailable ? 2 : 1);
  const ceoJob = enqueuedJobs.find((job) => job.metadata.type === "person-ceo-enrichment");
  const categoryJob = enqueuedJobs.find((job) => job.metadata.type === "company-directory-classification");
  if (ceoAvailable) {
    assert.equal(ceoJob.metadata.payload.personName, "张三");
    assert.equal(ceoJob.metadata.payload.companyName, "测试公司");
    assert.ok(ceoJob.metadata.payload.companyAliases.includes("测试公司"));
  } else {
    assert.equal(ceoJob, undefined);
    const published = state.entries.find(entry => entry.type === "公司");
    assert(published.modelCallWarnings.some(warning => warning.code === "CEO_EXTRACTION_UNAVAILABLE"));
  }
  assert.equal(categoryJob.metadata.payload.entryId, "entry1");
  assert.equal(result.relatedJobs.length, ceoAvailable ? 1 : 0);
  const gateAudit = audits.find((item) => item.type === "company.quality_gate");
  assert.equal(gateAudit?.payload.decision, "review");
  assert.equal(gateAudit?.payload.gateDecision, "review");
  assert.equal(gateAudit?.payload.publishDecision, "allowed");
  assert.equal(gateAudit?.payload.enforced, false);
  assert.equal(gateAudit?.payload.findings.includes("material_evidence_weak"), true);
  assert.equal(audits.some((item) => item.type === "draft.approve.blocked"), false);
});

test("approveDraft updates existing company when draft title matches company alias", async () => {
  const normalizer = createNormalizer();
  let state = {
    entries: [{
      id: "entry1",
      title: "硅动科技",
      type: "公司",
      status: "已发布",
      summary: "旧摘要",
      companyIntro: "旧介绍",
      companyAliases: ["硅基流动"],
      sections: { 公司简介: "旧介绍" },
      sourceIds: [],
      tags: [],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "硅基流动新资料",
      parsedText: "硅基流动发布新模型服务，继续提供 AI 基础设施能力。",
      publicPages: [],
      usedBy: []
    }],
    drafts: [{
      id: "draft1",
      title: "硅基流动",
      type: "公司",
      summary: "硅基流动发布新模型服务。",
      companyIntro: "硅基流动发布新模型服务，继续提供 AI 基础设施能力。",
      sections: { 公司简介: "硅基流动发布新模型服务。" },
      sourceIds: ["src1"],
      tags: ["公司"],
      createdAt: "2026-06-17"
    }],
    pipeline: [{ id: "pipe1", title: "硅基流动新资料", status: "待更新", stepsDone: 5 }]
  };
  const service = createEntryWorkflowService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    appendAuditEvent: async () => {},
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-17T00:00:00.000Z",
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
  assert.equal(result.entryId, "entry1");
  assert.equal(state.entries.filter((entry) => entry.type === "公司").length, 1);
  const companyEntry = state.entries.find((entry) => entry.id === "entry1");
  assert.equal(companyEntry.title, "硅动科技");
  assert.deepEqual(companyEntry.sourceIds, ["src1"]);
  assert.equal(state.drafts.length, 0);
});
