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


test("company ingest resumes from checkpointed model analysis after restart", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  let checkpointData = null;
  let analyzeCalls = 0;
  let archiveCalls = 0;
  let crashAfterAnalysisCheckpoint = true;
  const service = createIngestService({
    readState: async () => state,
    writeState: async () => {},
    appendAuditEvent: async () => {},
    crawlerService: {
      fetchCompanyPublicInfo: async () => ({
        urls: ["https://example.com/resume"],
        pages: [{ url: "https://example.com/resume", title: "公开资料", rawText: "公开资料正文：续跑公司公开产品信息。" }],
        text: "[S1] 公开资料\n续跑公司公开产品信息。"
      }),
      buildSearchSummaryMaterialText: () => ""
    },
    researchAgentService: {
      enrichCompanyMaterial: async (material) => ({
        plan: { gaps: [], queries: [] },
        urls: [],
        pages: [],
        text: material.text.includes("补充检索") ? "" : "补充检索资料正文。"
      })
    },
    modelAnalysisService: {
      analyzeMaterial: async (material) => {
        analyzeCalls += 1;
        if (analyzeCalls > 1) throw new Error("model should not be called on resume");
        return normalizeAnalysisResult({
          ...analyzeMaterialLocally(material, deps),
          title: "续跑公司",
          type: "公司",
          summary: "续跑公司是一家 AI 企业。",
          sections: { 公司简介: "续跑公司提供企业 AI 服务。" },
          engine: "deepseek",
          confidence: "0.9"
        }, deps);
      }
    },
    entityExtractionService: {
      extractEntities: async () => []
    },
    materialArchive: {
      archiveMaterial: async () => {
        archiveCalls += 1;
        return "/tmp/resume-archive";
      }
    },
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy,
    minParsedTextLength: 20,
    cleanPublicPageText,
    throwIfAborted: () => {},
    id: (() => {
      let next = 0;
      return (prefix) => `${prefix}_resume_${++next}`;
    })(),
    now: () => "2026/6/25 10:00:00",
    normalizer
  });
  const payload = {
    companyName: "续跑公司",
    materials: [{ title: "续跑资料.md", text: "续跑公司是一家 AI 企业。", path: "browser-local://resume.md" }],
    uploader: "测试用户",
    channel: "测试上传"
  };
  const checkpoint = async (patch) => {
    checkpointData = { ...(checkpointData || {}), ...patch };
    const materialRecords = Object.values(patch.ingestMaterials || {});
    if (crashAfterAnalysisCheckpoint && materialRecords.some((record) => record.analysisResult)) {
      throw new Error("simulate restart after analysis checkpoint");
    }
  };

  await assert.rejects(() => service.ingestMaterials(payload, {
    checkpoint: async () => ({ ok: false, error: "preparation checkpoint unavailable" })
  }), /preparation checkpoint unavailable/);
  assert.equal(analyzeCalls, 0);
  assert.equal(archiveCalls, 0);

  await assert.rejects(() => service.ingestMaterials(payload, { checkpoint }), /simulate restart/);
  assert.equal(analyzeCalls, 1);
  assert.equal(archiveCalls, 0);
  assert.ok(Object.values(checkpointData.ingestMaterials || {}).some((record) => record.analysisResult?.draft?.title === "续跑公司"));
  assert.ok(Object.values(checkpointData.ingestMaterials || {}).some((record) => record.companyResearchGroups?.status === "analyzed"));

  crashAfterAnalysisCheckpoint = false;
  const result = await service.ingestMaterials(payload, { checkpointData, checkpoint });

  assert.equal(result.ok, true);
  assert.equal(analyzeCalls, 1);
  assert.equal(archiveCalls, 1);
  assert.equal(state.sources.length, 1);
  assert.equal(state.drafts.length, 1);
  assert.equal(state.drafts[0].title, "续跑公司");
  assert.ok(Object.values(checkpointData.ingestMaterials || {}).some((record) => record.companyResearchGroups?.groups?.business));
});

test("company ingest preserves markdown tables in archived cleaned text", async () => {
  const state = createState();
  const normalizer = createNormalizer();
  const deps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  const archived = [];
  const tableText = [
    "Triveni Bio 融资资料",
    "",
    "| Funding Date | Round | Amount Raised | Investors |",
    "| --- | --- | --- | --- |",
    "| 06/17/2026 | Series C | $65.25MM | Ascenta Capital, Atlas Venture |"
  ].join("\n");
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
        title: "Triveni Bio",
        type: "公司",
        cleanedText: tableText.replace(/\s+/g, " "),
        engine: "deepseek"
      }, deps)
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
    normalizer
  });

  const result = await service.ingestMaterials({
    companyName: "Triveni Bio",
    materials: [{
      title: "Triveni Bio 飞书消息",
      text: tableText,
      path: "https://example.com/triveni",
      sourceType: "飞书资料"
    }],
    uploader: "飞书用户",
    channel: "飞书"
  });

  assert.equal(result.ok, true);
  assert.equal(archived.length, 1);
  assert.match(archived[0].cleanedText, /\| Funding Date \| Round \| Amount Raised \| Investors \|/);
  assert.match(archived[0].cleanedText, /\| --- \| --- \| --- \| --- \|/);
  assert.doesNotMatch(archived[0].cleanedText, /Funding Date \| Round \| Amount Raised \| Investors \| \| ---/);
});
