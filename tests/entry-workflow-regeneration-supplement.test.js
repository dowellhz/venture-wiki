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

test("regeneration supplements low-quality fields with bounded public search", async () => {
  const normalizer = createNormalizer();
  const audits = [];
  const queryItems = [];
  let analyzeCalls = 0;
  let idCounter = 0;
  let state = {
    entries: [{
      id: "entry1",
      title: "补搜科技",
      type: "公司",
      status: "已发布",
      summary: "补搜科技是一家企业服务公司。",
      companyIntro: "补搜科技是一家企业服务公司，已有条目包含可用的历史信息和基础介绍。",
      companyIntroData: {},
      sections: {
        公司简介: "补搜科技是一家企业服务公司。",
        CEO: "张三",
        财务与经营数据: "| 年份 | 营收 |\n| --- | --- |\n| 2024年 | 1亿元 |"
      },
      sourceIds: ["src1"],
      tags: [],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "补搜科技旧资料",
      parsedText: "补搜科技旧资料正文，包含公司介绍但缺少最新 CEO 和财务数据。",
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
            title: "补搜科技",
            type: "公司",
            summary: "补搜科技是一家企业服务公司。",
            companyIntro: "补搜科技是一家企业服务公司。",
            sections: {
              公司简介: "补搜科技是一家企业服务公司。",
              CEO: "公司成立于2020年",
              财务与经营数据: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
              风险与问题: "初稿识别到客户集中度风险。",
              观点: "初稿认为补搜科技需要验证企业客户复购。"
            },
            confidence: "0.5"
          };
        }
        assert.match(material.text, /字段质量不足后触发的补充检索资料/);
        assert.doesNotMatch(material.text, /OTHER ENTITY/);
        return {
          title: "补搜科技",
          type: "公司",
          summary: "补搜科技是一家企业服务公司。",
          companyIntro: "补搜科技是一家企业服务公司。",
          sections: {
            公司简介: "补搜科技是一家企业服务公司。",
            CEO: "李四",
            财务与经营数据: "| 年份 | 营收 |\n| --- | --- |\n| 2025年 | 2亿元 |",
            风险与问题: "",
            观点: ""
          },
          confidence: "0.75"
        };
      },
      classifyCompanySourcePages: async (_entry, pages) => pages.map((page, index) => ({
        index,
        relevant: !String(page.url || "").includes("other-company"),
        confidence: 0.99,
        reason: String(page.url || "").includes("other-company") ? "属于另一家公司" : "目标公司页面",
        evidenceQuote: String(page.rawText || "").slice(0, 80)
      }))
    },
    crawlerService: {
      fetchCompanyInfoByQueries: async (companyName, queries) => {
        assert.equal(companyName, "补搜科技");
        queryItems.push(...queries);
        return {
          pages: [{
            title: "补搜科技公开资料",
            url: "https://example.com/busou",
            rawText: "补搜科技 CEO 李四。2025年营收2亿元。",
            searchSummary: "补搜科技 CEO 李四，2025年营收2亿元。"
          }, {
            title: "另一家公司",
            url: "https://other-company.test/profile",
            rawText: "另一家公司 OTHER ENTITY 的业务和财务资料。",
            searchSummary: "另一家公司资料"
          }],
          text: "补搜科技 CEO 李四。2025年营收2亿元。\n\n另一家公司 OTHER ENTITY 的业务和财务资料。"
        };
      }
    },
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_${++idCounter}`,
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
  assert(queryItems.length > 0);
  assert(queryItems.length <= 27);
  const queryCountsBySection = queryItems.reduce((counts, query) => {
    counts[query.section] = (counts[query.section] || 0) + 1;
    return counts;
  }, {});
  assert(Object.values(queryCountsBySection).every((count) => count <= 3));
  assert.equal(state.drafts.length, 1);
  assert.equal(state.drafts[0].sections.CEO, "李四");
  assert.match(state.drafts[0].sections.财务与经营数据, /2亿元/);
  assert.match(state.drafts[0].sections.风险与问题, /客户集中度风险/);
  assert.match(state.drafts[0].sections.观点, /企业客户复购/);
  const supplementalSource = state.sources.find((source) => source.title === "补搜科技 字段补搜");
  assert.equal(Boolean(supplementalSource), true);
  assert.deepEqual(supplementalSource.publicPages.map((page) => page.url), ["https://example.com/busou"]);
  assert.doesNotMatch(supplementalSource.parsedText, /OTHER ENTITY/);
  const collectedAudit = audits.find((item) => item.type === "entry.field_supplement.sources_collected");
  const appliedAudit = audits.find((item) => item.type === "entry.field_supplement.applied");
  assert.equal(Boolean(collectedAudit), true);
  assert.equal(Boolean(appliedAudit), true);
  assert(collectedAudit.detail.fields.length <= 9);
});

test("regeneration searches financing history round by round when late round exists", async () => {
  const normalizer = createNormalizer();
  const queryItems = [];
  let analyzeCalls = 0;
  let state = {
    entries: [{
      id: "entry1",
      title: "逐轮科技",
      type: "公司",
      status: "已发布",
      summary: "逐轮科技是一家测试公司。",
      companyIntro: "逐轮科技是一家测试公司。",
      sections: {
        公司简介: "逐轮科技是一家测试公司。",
        融资历史: "2026年｜F轮｜金额：10亿元｜投资方：测试资本"
      },
      sourceIds: ["src1"],
      tags: [],
      versions: []
    }],
    sources: [{
      id: "src1",
      title: "逐轮科技旧资料",
      parsedText: "逐轮科技已有F轮融资记录。",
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
        analyzeCalls += 1;
        if (analyzeCalls === 1) {
          return {
            title: "逐轮科技",
            type: "公司",
            summary: "逐轮科技是一家测试公司。",
            companyIntro: "逐轮科技是一家测试公司。",
            sections: {
              公司简介: "逐轮科技是一家测试公司。",
              融资历史: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
            },
            confidence: "0.5"
          };
        }
        assert.match(material.text, /字段质量不足后触发的补充检索资料/);
        return {
          title: "逐轮科技",
          type: "公司",
          summary: "逐轮科技是一家测试公司。",
          companyIntro: "逐轮科技是一家测试公司。",
          sections: {
            公司简介: "逐轮科技是一家测试公司。",
            融资历史: "2026年｜F轮｜金额：10亿元｜投资方：测试资本"
          },
          confidence: "0.7"
        };
      }
    },
    crawlerService: {
      fetchCompanyInfoByQueries: async (companyName, queries) => {
        assert.equal(companyName, "逐轮科技");
        queryItems.push(...queries);
        return {
          pages: [{
            title: "逐轮科技融资历史",
            url: "https://example.com/rounds",
            rawText: "逐轮科技 天使轮 A轮 B轮 C轮 D轮 E轮 F轮 融资历史。",
            searchSummary: "逐轮科技融资历史"
          }],
          text: "逐轮科技 天使轮 A轮 B轮 C轮 D轮 E轮 F轮 融资历史。"
        };
      }
    },
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_round`,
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
});
