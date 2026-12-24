const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createEntryWorkflowService, hydrateArchivedUploadedText, buildRegenerationMaterialText } = require("../entry/entry-workflow-service.js");
const { createEntryRegenerationSourceHydrationService } = require("../ingest/public.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const {
  createEntryRegenerationStateAdapter
} = require("../storage/local/entry-regeneration-state-adapter.js");
const {
  getCompanyDirectoryClassificationSignature
} = require("../shared/company-investment-category-matcher.js");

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

test("regeneration material falls back to archived uploaded markdown", async () => {
  const archivePath = fs.mkdtempSync(path.join(os.tmpdir(), "enterprise-wiki-archive-"));
  fs.writeFileSync(path.join(archivePath, "uploaded.md"), "上传资料正文：星辰天合 De-VIE 投资备忘录正文，包含融资条款、客户结构和业务更新。");
  const source = {
    id: "src1",
    title: "XSky De-VIE Round Investment Memo.docx",
    type: "员工上传资料",
    parsedText: "当前文件未解析到正文。",
    archivePath,
    publicPages: []
  };

  await hydrateArchivedUploadedText([source]);
  const materialText = buildRegenerationMaterialText([source], {
    cleanText: (text) => String(text || ""),
    isUsableSourcePage: () => true
  });

  assert.match(materialText, /De-VIE 投资备忘录正文/);
  assert.doesNotMatch(materialText, /当前文件未解析到正文/);
});

test("repository regeneration persists failed source extraction without full state write", async () => {
  const source = {
    id: "src_pending",
    title: "补充文件",
    channel: "人工添加文件",
    pendingExtraction: true,
    uploadedFile: { name: "bad.pdf", dataBase64: "x" },
    usedBy: ["entry1"]
  };
  const writes = [];
  const service = createEntryWorkflowService({
    regenerationSourceHydrationService: createEntryRegenerationSourceHydrationService,
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async () => {},
    modelAnalysisService: {
      analyzeMaterial: async () => {
        throw new Error("analysis should not run");
      }
    },
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
    cleanText: (text) => String(text || ""),
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => String(text || ""),
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    documentExtractionService: {
      extractFile: async () => ({ ok: false, error: "解析失败" })
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readEntrySourceState: async () => ({
        entries: [{ id: "entry1", title: "测试公司", type: "公司", status: "已发布", sourceIds: ["src_pending"] }],
        sources: [source],
        drafts: [],
        pipeline: []
      }),
      commitRegenerationDraftState: async () => {
        throw new Error("commit should not run");
      },
      writeSourceRecord: async (nextSource) => {
        writes.push(nextSource);
        return { ok: true };
      }
    }
  });

  await assert.rejects(
    () => service.regenerateEntryDraft({ entryId: "entry1", autoApprove: false }),
    /读取文件失败/
  );

  assert.equal(writes.length, 1);
  assert.equal(writes[0].id, "src_pending");
  assert.equal(writes[0].pendingExtraction, true);
  assert.equal(writes[0].requireSourceVerification, true);
});

test("regeneration retries final write by replaying on latest state after stale rejection", async () => {
  const normalizer = createNormalizer();
  const audits = [];
  let idCounter = 0;
  const initialState = {
    entries: [{
      id: "entry1",
      title: "重试科技",
      type: "公司",
      status: "已发布",
      summary: "重试科技提供企业服务。",
      companyIntro: "重试科技提供企业服务。",
      sections: { 公司简介: "重试科技提供企业服务。" },
      sourceIds: ["src1"],
      tags: [],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "重试科技资料",
      parsedText: "重试科技提供企业服务，最新材料显示公司已经推出新的风控产品并服务金融客户。",
      publicPages: [],
      usedBy: ["entry1"]
    }],
    drafts: [],
    pipeline: []
  };
  const latestState = {
    ...JSON.parse(JSON.stringify(initialState)),
    entries: [
      {
        ...JSON.parse(JSON.stringify(initialState.entries[0])),
        tags: ["并发更新"]
      },
      {
        id: "entry2",
        title: "并发新增",
        type: "公司",
        status: "已发布",
        summary: "另一个任务新增的条目。",
        sections: {},
        sourceIds: [],
        versions: []
      }
    ]
  };
  let readCalls = 0;
  let writeCalls = 0;
  let persistedState = null;
  const service = createEntryWorkflowService({
    readState: async () => {
      readCalls += 1;
      return JSON.parse(JSON.stringify(readCalls === 1 ? initialState : latestState));
    },
    writeState: async (next) => {
      writeCalls += 1;
      if (writeCalls === 1) {
        throw new Error("State changed during long-running task; refusing stale content overwrite.");
      }
      persistedState = next;
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    modelAnalysisService: {
      analyzeMaterial: async () => ({
        title: "重试科技",
        type: "公司",
        summary: "重试科技提供企业服务。",
        companyIntro: "重试科技提供企业服务，并推出新的风控产品服务金融客户。",
        sections: {
          公司简介: "重试科技提供企业服务，并推出新的风控产品服务金融客户。",
          产品与服务: "新的风控产品服务金融客户。"
        },
        confidence: "0.8"
      })
    },
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_${++idCounter}`,
    now: () => "2026-06-23T00:00:00.000Z",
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
  assert.equal(writeCalls, 2);
  assert.equal(persistedState.entries.some((entry) => entry.id === "entry2"), true);
  const updated = persistedState.entries.find((entry) => entry.id === "entry1");
  assert(updated.tags.includes("并发更新"));
  assert.match(updated.companyIntro, /风控产品/);
  assert(audits.some((item) => item.type === "entry.regenerate.stale_retry"));
});

test("targeted remediation reapplies the field guard at the final state write boundary", async () => {
  const companyTaxonomy = [{
    level1: "AI 与智能化",
    level2: ["AI 应用"]
  }];
  const baseline = {
    id: "entry_targeted",
    title: "定向修复公司",
    type: "公司",
    status: "已发布",
    summary: "原摘要",
    companyIntro: "原简介",
    companyAliases: ["Targeted Ltd."],
    tags: ["公司"],
    sourceIds: ["source_old"],
    sections: {
      公司定位: "原公司定位",
      产品与服务: "",
      经营进展: "原经营进展",
      投资领域: "AI 与智能化 / AI 应用"
    },
    companyIntroData: {
      basicInfo: { 投资领域: "AI 与智能化 / AI 应用" }
    }
  };
  baseline.directoryCategoryClassification = {
    version: 2,
    method: "ai",
    model: "test-model",
    classifiedAt: "2026-07-26T00:00:00.000Z",
    sourceSignature: getCompanyDirectoryClassificationSignature(baseline),
    categories: [{
      level1: "AI 与智能化",
      level2: "AI 应用",
      confidence: 0.95,
      reason: "主营企业 AI 应用"
    }]
  };
  const state = {
    companyTaxonomy,
    entries: [{
      ...JSON.parse(JSON.stringify(baseline)),
      summary: "错误改写摘要",
      companyAliases: ["Wrong alias"],
      tags: ["公司", "AI 草稿", "重新生成"],
      sourceIds: ["source_old", "source_new"],
      sections: {
        公司定位: "",
        产品与服务: "基于来源确认的企业产品套件。",
        经营进展: ""
      }
    }],
    drafts: [],
    sources: [],
    pipeline: []
  };
  let persisted = null;
  const adapter = createEntryRegenerationStateAdapter({
    readState: async () => state,
    writeState: async (next) => {
      persisted = JSON.parse(JSON.stringify(next));
    },
    appendAuditEvent: async () => {},
    approveDraftInState: async () => ({ ok: true, entryId: baseline.id }),
    appendRegenerationCoverageAudit: async () => {},
    sanitizePublishedCompanyIntroAfterRegeneration: () => {},
    companyProfileV2Options: { mode: "write" }
  });

  await adapter.persistRegenerationState({
    state,
    payload: {
      actor: "自动定向修复",
      remediationPlan: { planId: "plan_1", targetSections: ["产品与服务"] },
      targetFields: ["产品与服务"]
    },
    originalEntryId: baseline.id,
    draft: { id: "draft_targeted" },
    workingSources: [],
    pipelineItem: { id: "pipeline_targeted" },
    entrySourceIdsForDraftQueue: baseline.sourceIds,
    autoApprove: true,
    approval: { ok: true, entryId: baseline.id },
    previousEntrySnapshot: baseline
  });

  const entry = persisted.entries[0];
  assert.equal(entry.summary, baseline.summary);
  assert.equal(entry.sections.公司定位, baseline.sections.公司定位);
  assert.equal(entry.sections.经营进展, baseline.sections.经营进展);
  assert.equal(entry.sections.产品与服务, "基于来源确认的企业产品套件。");
  assert.deepEqual(entry.companyAliases, baseline.companyAliases);
  assert.deepEqual(entry.tags, baseline.tags);
  assert.deepEqual(entry.sourceIds, ["source_old", "source_new"]);
  assert.equal(
    entry.directoryCategoryClassification.sourceSignature,
    getCompanyDirectoryClassificationSignature(entry)
  );
});
