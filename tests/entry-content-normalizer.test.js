const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryContentNormalizer: createEntryContentNormalizerBase } = require("../entry/entry-content-normalizer.js");
const { syncCompanySectionsFromIntroData } = require("../company/public.js");
const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const { templates, INTAKE_RULES } = require("../shared/shared-config.js");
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

function createEntryContentNormalizer(deps = {}) {
  return createEntryContentNormalizerBase({
    ...deps,
    syncCompanySectionsFromIntroData: deps.syncCompanySectionsFromIntroData || syncCompanySectionsFromIntroData
  });
}

test("approval normalization keeps a reviewed financial clear without removing technical content", () => {
  const normalizer = createNormalizer();
  const service = createEntryContentNormalizer({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeSections: normalizer.normalizeSections,
    syncCompanyIntroSection: (type, sections, intro) => syncCompanyIntroSection(type, sections, intro, normalizer)
  });
  const result = service.normalizeCompanyDraftContent({
    title: "测试公司", type: "公司", summary: "测试公司是一家基因编辑技术研发商。",
    companyIntroData: { positioning: { content: "团队已积累多项PCT专利和中国专利，并有近十项发明专利在申请中。" } },
    sections: { 财务与经营数据: "", 技术与产品壁垒: "团队已积累多项PCT专利。" },
    clearedSections: ["财务与经营数据"]
  });
  assert.equal(result.sections.财务与经营数据, "");
  assert.match(result.sections.技术与产品壁垒, /PCT专利/);
  assert.match(result.companyIntro, /近十项发明专利/);
});

test("reviewed clearing does not discard a newly supplied financial value or other core fields", () => {
  const { preserveValidatedSectionClears } = require("../quality/field-update-guard.js");
  const record = { sections: { 财务与经营数据: "2025年营收100万元", 核心业务: "芯片研发" } };
  assert.deepEqual(preserveValidatedSectionClears(record, {
    sections: record.sections, clearedSections: ["财务与经营数据", "核心业务"]
  }), record);
});

test("entry content normalizer renders company intro from canonical data", () => {
  const normalizer = createNormalizer();
  const service = createEntryContentNormalizer({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeSections: normalizer.normalizeSections,
    syncCompanyIntroSection: (type, sections, intro) => syncCompanyIntroSection(type, sections, intro, normalizer)
  });

  const result = service.normalizeCompanyDraftContent({
    title: "测试公司",
    type: "公司",
    summary: "测试公司是一家数据基础设施公司。",
    companyIntroData: {
      oneLine: { content: "测试公司是一家数据基础设施公司。" },
      basicInfo: { 成立时间: "2024年" },
      products: { content: "核心产品为数据平台。" }
    },
    companyIntro: "旧文本不应成为唯一来源。",
    sections: { CEO: "创始人张三。" }
  });

  assert.match(result.companyIntro, /^1\. 一句话简介\n测试公司是一家数据基础设施公司。/);
  assert.match(result.companyIntro, /\n\n2\. 公司基本信息\n公司名称：测试公司\n成立时间：2024年/);
  assert.match(result.companyIntro, /\n\n5\. 产品与服务\n核心产品为数据平台。/);
  assert.equal(result.companyIntroData.basicInfo.公司名称, "测试公司");
  assert.equal(result.companyIntroData.basicInfo.成立时间, "2024年");
  assert.match(result.sections.公司简介, /测试公司是一家数据基础设施公司/);
});

test("entry content normalizer strips website title prefix without cross-field pollution", () => {
  const normalizer = createNormalizer();
  const service = createEntryContentNormalizer({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeSections: normalizer.normalizeSections,
    syncCompanyIntroSection: (type, sections, intro) => syncCompanyIntroSection(type, sections, intro, normalizer)
  });

  const result = service.normalizeCompanyDraftContent({
    title: "茵诺医药",
    type: "公司",
    summary: "公司介绍_关于茵诺_北京茵诺医药科技有限公司官网 北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业，也是一家充满活力的创新药研发生产企业。",
    companyIntroData: {
      oneLine: {
        content: "北京茵诺医药科技有限公司是一家创新药研发生产企业，专注于诊断和靶向药物研发。"
      },
      basicInfo: { 公司名称: "北京茵诺医药科技有限公司", 成立时间: "2016年" }
    },
    companyIntro: "公司介绍_关于茵诺_北京茵诺医药科技有限公司官网 北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业。",
    sections: {
      公司简介: "公司介绍_关于茵诺_北京茵诺医药科技有限公司官网 北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业。",
      融资历史: "| 轮次 | 时间 | 投资方 |\n| --- | --- | --- |\n| E轮 | 2026-03 | 观新生元创投、人合资本 |",
      财务与经营数据: "官网/公开资料披露：累计融资金额750+ Million RMB，研发中心2600+㎡，授权发明专利20项。"
    }
  });

  assert.equal(result.summary, "北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业，也是一家充满活力的创新药研发生产企业。");
  assert.match(result.sections.公司简介, /北京茵诺医药科技有限公司成立于2016年，是一家国家高新技术企业/);
  assert.doesNotMatch(result.summary, /公司介绍_关于|官网/);
  assert.doesNotMatch(result.sections.公司简介, /公司介绍_关于|官网/);
  assert.match(result.sections.融资历史, /E轮/);
  assert.match(result.sections.财务与经营数据, /累计融资金额750\+ Million RMB/);
});

test("entry content normalizer syncs progress financial metrics into financial section", () => {
  const { normalizeAnalysisResult } = require("../ingest/ingest-service.js");
  const normalizer = createNormalizer();

  const result = normalizeAnalysisResult({
    title: "鼎泰药物",
    type: "公司",
    summary: "鼎泰药物是一家CRO。",
    sections: {
      经营进展: "财务指标情况：2025上半年营收6471.2万元。总体经营情况：业务持续推进。"
    },
    engine: "deepseek"
  }, {
    templates,
    normalizer,
    investmentFieldTaxonomy: []
  });

  assert.match(result.sections.财务与经营数据, /\| 年份 \| 营收 \| 净利润 \| 增幅 \|/);
  assert.match(result.sections.财务与经营数据, /\| 2025上半年 \| 6471\.2万元 \| - \| - \|/);
  assert.equal(result.formattedSections.财务与经营数据.tables.length, 1);
  assert.match(result.companyIntro, /总体经营情况：业务持续推进。/);
  assert.match(result.companyIntro, /经营指标概述：2025上半年：营收6471.2万元。/);
});

test("analysis normalization backfills missing investment section from company intro basic info", () => {
  const { normalizeAnalysisResult } = require("../ingest/ingest-service.js");
  const normalizer = createNormalizer();

  const result = normalizeAnalysisResult({
    title: "茵诺",
    type: "公司",
    summary: "茵诺是一家创新药研发企业。",
    companyIntroData: {
      oneLine: { content: "茵诺是一家创新药研发企业。" },
      basicInfo: { 公司名称: "北京茵诺医药科技有限公司", 所属行业: "医疗健康" },
      products: { content: "公司专注创新药研发和靶向药物。" }
    },
    sections: {
      公司简介: "茵诺是一家创新药研发企业。",
      投资领域: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    },
    engine: "deepseek"
  }, {
    templates,
    normalizer,
    investmentFieldTaxonomy: [],
    intakeRules: INTAKE_RULES
  });

  assert.equal(result.sections.投资领域, "医疗健康");
});

test("entry content normalizer restores competitor section from preview intro table", () => {
  const normalizer = createNormalizer();
  const service = createEntryContentNormalizer({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeSections: normalizer.normalizeSections,
    syncCompanyIntroSection: (type, sections, intro) => syncCompanyIntroSection(type, sections, intro, normalizer)
  });

  const result = service.normalizeCompanyDraftContent({
    title: "月之暗面",
    type: "公司",
    summary: "月之暗面是一家大模型公司。",
    companyIntro: [
      "1. 一句话简介",
      "月之暗面是一家大模型公司。",
      "",
      "8. 市场与行业",
      "月之暗面融资规模位居行业前列。 | 竞争对手 | 竞争领域/特点 | 来源 | | --- | --- | --- | | 智谱AI | 同为AI六小虎 | [S1] | | MiniMax | 同为大模型创业公司 | [S2] |",
      "",
      "10. 经营进展",
      "公司持续迭代 Kimi。"
    ].join("\n"),
    sections: {
      公司简介: "月之暗面是一家大模型公司。",
      行业地位: "月之暗面融资规模位居行业前列。",
      竞争对手: "当前来源未找到相关可确认信息，需补充材料或人工核验。"
    }
  });

  assert.match(result.sections.竞争对手, /\| 竞争对手 \| 竞争领域\/特点 \| 来源 \|/);
  assert.match(result.sections.竞争对手, /智谱AI/);
  assert.match(result.sections.竞争对手, /MiniMax/);
  assert.doesNotMatch(result.sections.竞争对手, /当前来源未找到/);
});

test("entry content normalizer backfills radar sections from structured company intro data", () => {
  const normalizer = createNormalizer();
  const service = createEntryContentNormalizer({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeSections: normalizer.normalizeSections,
    syncCompanyIntroSection: (type, sections, intro) => syncCompanyIntroSection(type, sections, intro, normalizer)
  });

  const result = service.normalizeCompanyDraftContent({
    title: "可灵AI",
    type: "公司",
    summary: "可灵AI是快手自研的多模态视频生成大模型体系。",
    companyIntroData: {
      oneLine: { content: "可灵AI是快手自研的多模态视频生成大模型体系。" },
      products: {
        content: "可灵AI提供文生视频、图生视频和多模态视频编辑功能。"
      },
      market: {
        content: "可灵AI创下全球视频大模型公司最大单笔融资纪录，投后估值180亿美元，产品技术稳居国内第一梯队。"
      },
      progress: {
        financialMetrics: "2025年全年营收约11亿元，净亏损19亿元；2026年第一季度单季营收超6.5亿元，同比增长超300%；2026年3月年化收入运行率接近5亿美元。",
        productTechProjects: "产品从1.0演进至3.0 Omni，过去一年完成26次迭代，累计发表论文122篇，开源项目21个。",
        marketCustomers: "截至2026年6月，全球用户突破1亿，企业客户近5万家。",
        nextPlan: "募集资金用于模型迭代、商业化拓展与全球化团队搭建。"
      }
    },
    sections: {
      公司简介: "可灵AI是快手自研的多模态视频生成大模型体系。",
      核心业务: "",
      财务与经营数据: "",
      行业地位: "",
      近期动态: ""
    }
  });

  assert.match(result.sections.核心业务, /文生视频/);
  assert.match(result.sections.财务与经营数据, /营收约11亿元/);
  assert.match(result.sections.行业地位, /最大单笔融资纪录/);
  assert.match(result.sections.近期动态, /截至2026年6月/);
  assert.match(result.sections.近期动态, /26次迭代/);
});

test("entry content normalizer handles non-company defaults and optional hooks", () => {
  let synced;
  const service = createEntryContentNormalizer({
    normalizeSections: (_type, sections) => ({ ...sections, 标签: " normalized [S2] " }),
    syncCompanyIntroSection: (_type, sections, intro) => {
      synced = { sections, intro };
      return { ...sections, 正文: intro };
    }
  });
  const result = service.normalizeCompanyDraftContent({
    type: "人物",
    summary: " Alice is an engineer. [S1] ",
    companyIntro: "",
    sections: { 经历: " Builder [S3] " }
  });
  assert.equal(result.summary.trim(), "Alice is an engineer.");
  assert.equal(result.companyIntro.trim(), "Alice is an engineer.");
  assert.deepEqual(result.companyIntroData, {});
  assert.equal(result.sections.经历.trim(), "Builder");
  assert.equal(result.sections.标签.trim(), "normalized");
  assert.equal(synced.intro.trim(), "Alice is an engineer.");

  const plain = createEntryContentNormalizer({}).normalizeCompanyDraftContent({ type: "人物" });
  assert.equal(plain.summary, "");
  assert.equal(plain.companyIntro, "");
  assert.deepEqual(plain.sections, {});
});

test("entry content normalizer uses structured company fallbacks and rejects page-title chains", () => {
  const identity = (value) => String(value || "").trim();
  const service = createEntryContentNormalizer({
    normalizeWikiText: identity,
    normalizeCompanyIntroText: identity,
    normalizeSections: (_type, sections) => sections
  });
  const result = service.normalizeCompanyDraftContent({
    title: "Acme",
    type: "公司",
    summary: "官网 | 产品中心 | 关于我们",
    companyIntro: "",
    companyIntroData: {
      oneLine: { content: "Acme是一家提供企业软件解决方案的公司。" },
      basicInfo: { companyName: "Acme Holdings" }
    },
    sections: { 公司简介: "首页 > 公司介绍 > Acme 官网" }
  });
  assert.equal(result.summary, "Acme是一家提供企业软件解决方案的公司。");
  assert.equal(result.sections.公司简介, "Acme是一家提供企业软件解决方案的公司。");
  assert.match(result.companyIntro, /Acme是一家提供企业软件解决方案的公司/);
});

test("entry content normalizer strips website chrome before a legal company name", () => {
  const normalizer = createNormalizer();
  const service = createEntryContentNormalizer({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeSections: normalizer.normalizeSections
  });
  const result = service.normalizeCompanyDraftContent({
    title: "星云",
    type: "公司",
    summary: "公司详情 - 产品中心 - 星云科技有限公司 星云科技有限公司是一家提供云计算平台的企业。",
    companyIntroData: { basicInfo: { 公司名称: "星云科技有限公司" } },
    sections: { 公司简介: "公司介绍 | 官网 星云科技有限公司 星云科技有限公司是一家提供云计算平台的企业。" }
  });
  assert.equal(result.summary, "星云科技有限公司是一家提供云计算平台的企业。");
  assert.doesNotMatch(result.sections.公司简介, /^公司介绍/);
});

test("entry content normalizer strips repeated unseparated page headings before a legal company name", () => {
  const normalizer = createNormalizer();
  const service = createEntryContentNormalizer({
    normalizeWikiText: normalizer.normalizeWikiText,
    normalizeCompanyIntroText: normalizer.normalizeCompanyIntroText,
    normalizeSections: normalizer.normalizeSections
  });
  const definition = "江苏铌奥光电科技有限公司是一家薄膜铌酸锂光电芯片研发企业。";
  const polluted = `# 铌奥光电 公司详情 公司简介 公司简介 ${definition}`;
  const result = service.normalizeCompanyDraftContent({
    title: "铌奥光电",
    type: "公司",
    summary: polluted,
    companyIntro: polluted,
    companyIntroData: {
      oneLine: { content: polluted },
      basicInfo: { 公司名称: "江苏铌奥光电科技有限公司" }
    },
    sections: { 公司简介: polluted }
  });

  assert.equal(result.summary, definition);
  assert.equal(result.companyIntroData.oneLine.content, definition);
  assert.equal(result.sections.公司简介, definition);
});
