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
test("regeneration supplements fields with weak evidence even when content is present", async () => {
  const normalizer = createNormalizer();
  const audits = [];
  const queryItems = [];
  let analyzeCalls = 0;
  let state = {
    entries: [{
      id: "entry1",
      title: "弱证科技",
      type: "公司",
      status: "已发布",
      summary: "弱证科技是一家企业服务公司。",
      companyIntro: "弱证科技是一家企业服务公司。",
      sections: {
        公司简介: "弱证科技是一家企业服务公司。",
        商业模式: "弱证科技通过订阅制 SaaS 收费。"
      },
      sourceIds: ["src1"],
      tags: [],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "弱证科技当前正文",
      type: "当前正文",
      parsedText: "弱证科技通过订阅制 SaaS 收费。",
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
      analyzeMaterial: async (material) => {
        analyzeCalls += 1;
        if (analyzeCalls === 1) {
          return {
            title: "弱证科技",
            type: "公司",
            summary: "弱证科技是一家企业服务公司。",
            companyIntro: "弱证科技是一家企业服务公司。",
            sections: {
              公司简介: "弱证科技是一家企业服务公司。",
              商业模式: "弱证科技通过订阅制 SaaS 收费。"
            },
            fieldEvidence: [{
              field: "商业模式",
              status: "weak",
              sources: [{ sourceId: "src1", sourceTrust: "current_snapshot" }]
            }],
            confidence: "0.6"
          };
        }
        assert.match(material.text, /字段质量不足后触发的补充检索资料/);
        return {
          title: "弱证科技",
          type: "公司",
          summary: "弱证科技是一家企业服务公司。",
          companyIntro: "弱证科技是一家企业服务公司。",
          sections: {
            公司简介: "弱证科技是一家企业服务公司。",
            商业模式: "弱证科技官网披露采用订阅制 SaaS 收费，并提供企业版增值服务。"
          },
          fieldEvidence: [{
            field: "商业模式",
            status: "verified",
            sources: [{ sourceId: "src_1", sourceTrust: "official_page" }]
          }],
          confidence: "0.8"
        };
      }
    },
    crawlerService: {
      fetchCompanyInfoByQueries: async (companyName, queries) => {
        assert.equal(companyName, "弱证科技");
        queryItems.push(...queries);
        return {
          pages: [{
            title: "弱证科技官网",
            url: "https://example.com/ruozheng",
            rawText: "弱证科技官网披露采用订阅制 SaaS 收费，并提供企业版增值服务。",
            searchSummary: "弱证科技商业模式"
          }],
          text: "弱证科技官网披露采用订阅制 SaaS 收费，并提供企业版增值服务。"
        };
      }
    },
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_weak`,
    now: () => "2026-06-18T00:00:00.000Z",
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

  const result = await service.regenerateEntryDraft({ entryId: "entry1", autoApprove: false, actor: "测试" });

  assert.equal(result.ok, true);
  assert.equal(analyzeCalls, 2);
  assert(queryItems.some((item) => item.section === "商业模式"));
  assert.equal(state.drafts[0].fieldEvidence[0].status, "verified");
  const planAudit = audits.find((item) => item.type === "entry.field_supplement.plan");
  assert(planAudit.detail.reasons.some((item) => item.section === "商业模式" && item.reasons.includes("weak_evidence")));
});

test("regeneration backfills financing rounds even when financing table already looks usable", async () => {
  const normalizer = createNormalizer();
  const queryItems = [];
  const audits = [];
  let analyzeCalls = 0;
  let state = {
    entries: [{
      id: "entry1",
      title: "轮次完整性科技",
      type: "公司",
      status: "已发布",
      summary: "轮次完整性科技是一家测试公司。",
      companyIntro: "轮次完整性科技是一家测试公司。",
      sections: {
        公司简介: "轮次完整性科技是一家测试公司。",
        融资历史: "| 时间 | 轮次 | 金额 | 投资方 |\n| --- | --- | --- | --- |\n| 2026年 | F轮 | 10亿元 | 测试资本 |"
      },
      sourceIds: ["src1"],
      tags: [],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "轮次完整性科技旧资料",
      parsedText: "轮次完整性科技已有F轮融资记录。",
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
      analyzeMaterial: async () => {
        analyzeCalls += 1;
        return {
          title: "轮次完整性科技",
          type: "公司",
          summary: "轮次完整性科技是一家测试公司。",
          companyIntro: "轮次完整性科技是一家测试公司。",
          sections: {
            公司简介: "轮次完整性科技是一家测试公司。",
            融资历史: "| 时间 | 轮次 | 金额 | 投资方 |\n| --- | --- | --- | --- |\n| 2026年 | F轮 | 10亿元 | 测试资本 |"
          },
          confidence: "0.8"
        };
      }
    },
    crawlerService: {
      fetchCompanyInfoByQueries: async (companyName, queries) => {
        assert.equal(companyName, "轮次完整性科技");
        queryItems.push(...queries);
        return {
          pages: [{
            title: "轮次完整性科技融资历史",
            url: "https://example.com/rounds",
            rawText: "轮次完整性科技 天使轮 A轮 B轮 C轮 D轮 E轮 F轮 融资历史。",
            searchSummary: "轮次完整性科技融资历史"
          }],
          text: "轮次完整性科技 天使轮 A轮 B轮 C轮 D轮 E轮 F轮 融资历史。"
        };
      }
    },
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_round_table`,
    now: () => "2026-06-18T00:00:00.000Z",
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

  const result = await service.regenerateEntryDraft({ entryId: "entry1", autoApprove: false, actor: "测试" });
  const financingQueries = queryItems.filter((item) => item.section === "融资历史").map((item) => item.query);

  assert.equal(result.ok, true);
  assert.equal(analyzeCalls, 2);
  for (const round of ["天使轮", "Pre-A轮", "A轮", "B轮", "C轮", "D轮", "E轮", "F轮"]) {
    assert(financingQueries.some((query) => query.includes(round)), `missing ${round}`);
  }
  const planAudit = audits.find((item) => item.type === "entry.field_supplement.plan");
  assert(planAudit);
  assert(planAudit.detail.queries.some((item) => item.query.includes("B轮")));
  assert(planAudit.detail.queries.some((item) => item.query.includes("C轮")));
});
