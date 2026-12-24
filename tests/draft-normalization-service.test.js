const test = require("node:test");
const assert = require("node:assert/strict");
const { createDraftNormalizationService: createNormalizationService, valueToText } = require("../quality/draft-normalization-service.js");
const { buildCanonicalCompanyIntro } = require("../company/public.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const createDraftNormalizationService = (deps) => createNormalizationService({ ...deps, buildCanonicalCompanyIntro });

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

test("draft normalization preserves a reviewed empty financial section through fallback sync", () => {
  const service = createDraftNormalizationService({
    normalizeType: (value) => value,
    syncCompanyIntroSection: (_type, sections) => ({
      ...sections, 财务与经营数据: "团队已积累近十项发明专利。"
    })
  });
  const draft = service.normalizeDraft({
    title: "测试公司", type: "公司", sections: { 财务与经营数据: "" },
    clearedSections: ["财务与经营数据"],
    formattedSections: { 财务与经营数据: { kind: "financialData", tables: [] } }
  });
  assert.equal(draft.sections.财务与经营数据, "");
  assert.equal(draft.formattedSections.财务与经营数据, undefined);
  assert.deepEqual(draft.clearedSections, ["财务与经营数据"]);
});

test("draft normalizer normalizes source ids and strips object dumps", () => {
  const normalizer = createNormalizer();
  const service = createDraftNormalizationService({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeType: (type) => type,
    normalizeSections: normalizer.normalizeSections,
    syncCompanyIntroSection: (type, sections, intro) => syncCompanyIntroSection(type, sections, intro, normalizer)
  });

  const draft = service.normalizeDraft({
    title: "测试公司",
    type: "公司",
    summary: "[object Object]",
    companyIntroData: {
      oneLine: { content: "测试公司是一家企业服务公司。" },
      basicInfo: { 公司名称: "测试公司", 成立时间: "2024年" },
      foundingTeam: { content: "创始人张三，曾任大型科技公司研发负责人。" }
    },
    sections: {
      客户与案例: { content: "服务制造业客户。" },
      财务与经营数据: ""
    },
    clearedSections: ["财务与经营数据", "核心业务"],
    sourceIds: ["src1", "src1"],
    tags: ["公司", "公司", ""]
  });

  assert.deepEqual(draft.sourceIds, ["src1"]);
  assert.deepEqual(draft.tags, ["公司"]);
  assert.deepEqual(draft.clearedSections, ["财务与经营数据"]);
  assert.doesNotMatch(draft.summary, /\[object Object]/);
  assert.match(draft.companyIntro, /^1\. 一句话简介\n测试公司是一家企业服务公司。/);
  assert.deepEqual(draft.formattedSections["公司基本信息"], {
    kind: "basicInfoData",
    fields: {
      公司名称: "测试公司",
      成立时间: "2024年"
    }
  });
  assert.doesNotMatch(JSON.stringify(draft.sections), /\[object Object]/);
  assert.match(draft.sections.公司简介, /测试公司是一家企业服务公司/);
});

test("valueToText extracts readable object content", () => {
  assert.equal(valueToText({ content: "正文" }), "正文");
  assert.equal(valueToText({ rows: [{ year: "2025", revenue: "1亿" }] }), "rows：year：2025\nrevenue：1亿");
});
