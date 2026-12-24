const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeAnalysisResult, inferInvestmentField, selectSectionsForAnalysis, buildSections } = require("../ingest/ingest-service.js");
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



test("inferInvestmentField uses strict business evidence instead of dumping full taxonomy", () => {
  const fullDirectoryText = investmentFieldTaxonomy
    .map((item) => `${item.level1}：${item.level2.join("、")}`)
    .join("；");

  assert.equal(
    inferInvestmentField(fullDirectoryText, investmentFieldTaxonomy, INTAKE_RULES),
    INTAKE_RULES.noEvidenceText
  );

  const chipCompanyText = "川土微电子专注模拟芯片研发设计与销售，核心产品包括隔离与接口、驱动与电源、高性能模拟芯片，应用于工业控制和汽车电子。";
  const result = inferInvestmentField(chipCompanyText, investmentFieldTaxonomy, INTAKE_RULES);
  assert.match(result, /一级类目：半导体与硬件/);
  assert.match(result, /二级类目：芯片设计/);
  assert.doesNotMatch(result, /AI 与智能化/);
  assert.doesNotMatch(result, /医疗健康/);
});

test("company local fallback leaves missing prose sections empty instead of placeholders", () => {
  const normalizer = createNormalizer();
  const sections = buildSections("公司", "测试公司是一家企业服务公司。", {
    templates,
    intakeRules: INTAKE_RULES,
    investmentFieldTaxonomy: [],
    normalizer
  });

  assert.equal(sections.CEO, "");
  assert.equal(sections.创始团队, "");
  assert.equal(sections.核心业务, "");
});

test("selectSectionsForAnalysis keeps structured company intro facts in final sections", () => {
  const normalizer = createNormalizer();
  const sections = selectSectionsForAnalysis("公司", {
    engine: "deepseek",
    companyIntro: "茵诺是一家创新药研发企业。",
    companyIntroData: {
      basicInfo: { 公司名称: "北京茵诺医药科技有限公司", 所属行业: "医疗健康" },
      products: { content: "公司专注创新药研发和靶向药物。" }
    },
    sections: {
      公司简介: "茵诺是一家创新药研发企业。",
      投资领域: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    }
  }, "茵诺是一家创新药研发企业。", {
    templates,
    normalizer,
    investmentFieldTaxonomy: [],
    intakeRules: INTAKE_RULES
  });

  assert.equal(sections.投资领域, "医疗健康");
});

test("selectSectionsForAnalysis keeps AI industry above taxonomy fallback", () => {
  const normalizer = createNormalizer();
  const sections = selectSectionsForAnalysis("公司", {
    engine: "deepseek",
    companyIntro: "咖爷科技是一家商用咖啡机企业。",
    companyIntroData: {
      basicInfo: { 公司名称: "咖爷科技（苏州）有限公司", 所属行业: "先进制造" },
      products: { content: "公司专注智能制造和全自动商用咖啡机研发、生产与销售。" }
    },
    sections: {
      公司简介: "咖爷科技是一家商用咖啡机企业。",
      投资领域: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    }
  }, "咖爷科技是一家商用咖啡机企业。", {
    templates,
    normalizer,
    investmentFieldTaxonomy,
    intakeRules: INTAKE_RULES
  });

  assert.equal(sections.投资领域, "先进制造");
});

test("selectSectionsForAnalysis backfills operating and financing metrics from source text", () => {
  const normalizer = createNormalizer();
  const sourceText = [
    "Company Profile",
    "Founded in 2016, Beijing Inno Medicine Co. Ltd. stands as a dynamic novel drug discovery company.",
    "15000㎡",
    "Manufacturing site",
    "2600+㎡",
    "R&D Center",
    "750+ MillionRMB",
    "Cumulative financing amount",
    "20",
    "Granted invention patents"
  ].join("\n");
  const sections = selectSectionsForAnalysis("公司", {
    engine: "deepseek",
    companyIntro: "茵诺医药是一家创新药研发企业。",
    companyIntroData: {
      basicInfo: { 公司名称: "茵诺医药", 所属行业: "医疗健康" }
    },
    sections: {
      公司简介: "茵诺医药是一家创新药研发企业。",
      投资领域: "医疗健康：创新药",
      融资历史: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
      财务与经营数据: "当前来源未找到与「财务与经营数据」相关的可确认信息，"
    }
  }, sourceText, {
    templates,
    normalizer,
    investmentFieldTaxonomy: [],
    intakeRules: INTAKE_RULES
  });

  assert.match(sections.融资历史, /累计融资金额为750\+ Million RMB/);
  assert.match(sections.融资历史, /未披露具体融资轮次/);
  assert.match(sections.财务与经营数据, /累计融资金额750\+ Million RMB/);
  assert.match(sections.财务与经营数据, /生产基地15000㎡/);
  assert.match(sections.财务与经营数据, /研发中心2600\+㎡/);
  assert.match(sections.财务与经营数据, /授权发明专利20项/);
});

test("selectSectionsForAnalysis treats no financial disclosure as backfillable placeholder", () => {
  const normalizer = createNormalizer();
  const sourceText = [
    "750+ MillionRMB",
    "Cumulative financing amount",
    "15000㎡",
    "Manufacturing site"
  ].join("\n");
  const sections = selectSectionsForAnalysis("公司", {
    engine: "deepseek",
    companyIntro: "茵诺医药是一家创新药研发企业。",
    companyIntroData: {
      basicInfo: { 公司名称: "茵诺医药", 所属行业: "医疗健康" },
      progress: { financialMetrics: "无具体财务指标披露。" }
    },
    sections: {
      公司简介: "茵诺医药是一家创新药研发企业。",
      财务与经营数据: "无具体财务指标披露。"
    }
  }, sourceText, {
    templates,
    normalizer,
    investmentFieldTaxonomy: [],
    intakeRules: INTAKE_RULES
  });

  assert.match(sections.财务与经营数据, /累计融资金额750\+ Million RMB/);
  assert.match(sections.财务与经营数据, /生产基地15000㎡/);
});

test("normalizeAnalysisResult keeps CEO out of basic info unless model provides exact field", () => {
  const normalizer = createNormalizer();
  const deps = { templates, normalizer };
  const result = normalizeAnalysisResult({
    type: "公司",
    title: "自变量机器人",
    summary: "自变量机器人专注具身智能。",
    companyIntroData: {
      oneLine: { content: "自变量机器人专注具身智能。" },
      foundingTeam: { content: "创始人兼CEO王潜，本硕毕业于清华大学，南加州大学博士。" }
    },
    sections: {
      CEO: "王潜，自变量机器人创始人兼首席执行官。",
      创始团队: "创始人兼CEO王潜，本硕毕业于清华大学，南加州大学博士。"
    }
  }, deps);

  assert.equal(result.companyIntroData.basicInfo?.CEO, undefined);
  assert.match(result.companyIntroData.foundingTeam.content, /王潜/);
});

test("normalizeAnalysisResult rebuilds news-style one-line intro from business fields", () => {
  const normalizer = createNormalizer();
  const deps = { templates, normalizer };
  const result = normalizeAnalysisResult({
    type: "公司",
    title: "测试公司",
    summary: "消息称测试公司完成A轮融资。",
    companyIntroData: {
      oneLine: { content: "消息称测试公司完成A轮融资。" },
      products: { content: "测试公司是一家企业知识库公司，面向企业客户提供资料检索和自动化研究工具。" },
      financing: {
        rounds: [{ date: "2026年", round: "A轮", amount: "1亿元", investors: "测试资本", valuation: "" }]
      }
    },
    sections: {
      公司简介: "消息称测试公司完成A轮融资。"
    }
  }, deps);

  assert.equal(
    result.companyIntroData.oneLine.content,
    "测试公司是一家企业知识库公司，面向企业客户提供资料检索和自动化研究工具。"
  );
  assert.match(result.companyIntro, /1\. 一句话简介/);
  assert.doesNotMatch(result.companyIntro.split("\n").slice(0, 2).join("\n"), /完成A轮融资/);
});
