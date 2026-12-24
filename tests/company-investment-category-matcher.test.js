const assert = require("node:assert/strict");
const test = require("node:test");
const {
  companyCategoryRequiresAiConfirmation,
  getCompanyDirectoryCategoryCandidates,
  getCompanyInvestmentCategoryPairs,
  getCompanyInvestmentFieldText,
  inferCompanyInvestmentCategoryPairs,
  normalizeCompanyTaxonomy,
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature,
  looksLikeCompanyTaxonomyListing
} = require("../shared/company-investment-category-matcher.js");

const taxonomy = [
  { level1: "AI 与智能化", level2: ["大模型", "AI 应用", "AI Agent", "AI Infra"] },
  { level1: "半导体与硬件", level2: ["AI 芯片", "电子元器件"] },
  { level1: "医疗健康", level2: ["创新药", "医药研发工具"] },
  { level1: "物流与供应链", level2: ["物流平台"] }
];

test("company category matcher normalizes taxonomy variants and empty inputs", () => {
  assert.deepEqual(normalizeCompanyTaxonomy(null), []);
  assert.deepEqual(normalizeCompanyTaxonomy([{ level1: " 企业服务 ", level2: [
    { name: "网络安全" },
    { level2: "数据安全" },
    { label: "IT 运维" },
    { value: "数据存储" },
    " SaaS ",
    null
  ] }, { level1: "", level2: ["无效"] }]), [{
    level1: "企业服务",
    level2: ["网络安全", "数据安全", "IT 运维", "数据存储", "SaaS"]
  }]);
  assert.equal(companyCategoryRequiresAiConfirmation("大模型"), true);
  assert.equal(companyCategoryRequiresAiConfirmation({ level2: "网络安全" }), false);
  assert.equal(getCompanyInvestmentFieldText({}), "");
  assert.equal(looksLikeCompanyTaxonomyListing("", taxonomy), false);
});

test("company investment field display keeps explicit content independent of directory classification", () => {
  assert.equal(getCompanyInvestmentFieldText({
    sections: { 投资领域: "医疗健康：医疗器械" },
    companyIntroData: { basicInfo: { 投资领域: "其他 / 未明确领域" } }
  }), "医疗健康：医疗器械");

  assert.equal(getCompanyInvestmentFieldText({
    sections: { 投资领域: "其他 / 未明确领域" },
    companyIntroData: { basicInfo: { 所属行业: "保险科技" } }
  }), "保险科技");
});

test("company category matcher prefers the primary business over stale structured tags", () => {
  const pairs = getCompanyInvestmentCategoryPairs({
    title: "Rocket",
    summary: "Rocket是一家专注于罕见病基因疗法的生物技术公司，核心产品管线覆盖多种遗传疾病。",
    sections: {
      投资领域: "一级类目：AI 与智能化；二级类目：AI Agent、大模型；一级类目：物流与供应链；二级类目：物流平台；一级类目：半导体与硬件；二级类目：电子元器件"
    }
  }, taxonomy);

  assert.deepEqual(pairs, [{ level1: "医疗健康", level2: "创新药" }]);
});

test("company category matcher keeps at most two strongest types", () => {
  const pairs = inferCompanyInvestmentCategoryPairs(
    "测试公司是一家专注于大模型、AI Agent 和 AI 基础设施研发的平台。",
    taxonomy
  );

  assert.deepEqual(pairs, [
    { level1: "AI 与智能化", level2: "大模型" },
    { level1: "AI 与智能化", level2: "AI Agent" }
  ]);
});

test("company category matcher separates network security from data security", () => {
  const governedTaxonomy = [
    { level1: "企业服务", level2: ["数据安全", "网络安全"] },
    { level1: "文娱与内容", level2: ["文化服务"] }
  ];

  assert.deepEqual(inferCompanyInvestmentCategoryPairs(
    "Horizon3 主营自主进攻性网络安全、渗透测试与攻击面管理平台。",
    governedTaxonomy
  ), [{ level1: "企业服务", level2: "网络安全" }]);
  assert.deepEqual(inferCompanyInvestmentCategoryPairs(
    "公司主营数据保护、数据防泄漏与数据库安全解决方案。",
    governedTaxonomy
  ), [{ level1: "企业服务", level2: "数据安全" }]);
});

test("company category matcher maps 系列人间 into governed culture services", () => {
  const governedTaxonomy = [
    { level1: "文娱与内容", level2: ["文化服务"] }
  ];

  assert.deepEqual(inferCompanyInvestmentCategoryPairs(
    "系列人间是一家主营文化传播与公共文化服务的内容公司。",
    governedTaxonomy
  ), [{ level1: "文娱与内容", level2: "文化服务" }]);
});

test("company category matcher does not use a business word from another sentence", () => {
  const pairs = inferCompanyInvestmentCategoryPairs(
    "公司主营企业协作软件。客户案例曾提及物流平台和电子元器件。",
    taxonomy
  );

  assert.deepEqual(pairs, []);
});

test("company category matcher requires AI confirmation before labeling an AI-powered product as a large-model company", () => {
  const productTaxonomy = [
    ...taxonomy,
    { level1: "消费与零售", level2: ["消费电子", "新消费品牌"] },
    { level1: "半导体与硬件", level2: ["传感器"] }
  ];
  const company = {
    title: "今日宜休",
    summary: "今日宜休是一家聚焦睡眠健康与精力管理的AI产品公司，通过AI大模型与传感器技术开发睡眠产品。",
    sections: {
      投资领域: "消费与零售：新消费品牌",
      核心业务: "公司结合AI大模型与多模态传感器，交付睡眠健康智能硬件和精力管理服务。"
    }
  };

  assert.deepEqual(getCompanyDirectoryCategoryCandidates(company, productTaxonomy), [
    { level1: "AI 与智能化", level2: "大模型" },
    { level1: "半导体与硬件", level2: "传感器" },
    { level1: "AI 与智能化", level2: "AI 应用" },
    { level1: "消费与零售", level2: "消费电子" }
  ]);
  assert.deepEqual(getCompanyInvestmentCategoryPairs(company, productTaxonomy), [
    { level1: "消费与零售", level2: "消费电子" }
  ]);
});

test("company category matcher uses a current high-confidence AI classification", () => {
  const company = {
    title: "瑞启深空",
    summary: "瑞启深空是一家微小卫星研发制造商，提供遥感数据情报服务。",
    sections: { 投资领域: "航空航天与低空经济：卫星" },
    companyIntro: "公司采用图 RAG 与大模型融合技术处理遥感数据。"
  };
  const extendedTaxonomy = [
    ...taxonomy,
    { level1: "航空航天与低空经济", level2: ["卫星"] }
  ];
  company.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(extendedTaxonomy),
    categories: [{
      level1: "航空航天与低空经济",
      level2: "卫星",
      confidence: 0.97,
      reason: "主营微小卫星研发制造"
    }]
  };

  assert.deepEqual(getCompanyInvestmentCategoryPairs(company, extendedTaxonomy), [
    { level1: "航空航天与低空经济", level2: "卫星" }
  ]);
});

test("company category matcher accepts a large-model category only from a current AI classification", () => {
  const company = {
    title: "模型服务公司",
    summary: "公司面向开发者提供自研通用大模型 API 与 MaaS 服务。"
  };
  company.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy),
    categories: [{
      level1: "AI 与智能化",
      level2: "大模型",
      confidence: 0.96,
      reason: "主营自研通用模型 API"
    }]
  };

  assert.deepEqual(getCompanyInvestmentCategoryPairs(company, taxonomy), [
    { level1: "AI 与智能化", level2: "大模型" }
  ]);
});

test("company category matcher preserves valid AI classifications after taxonomy additions", () => {
  const company = {
    title: "瑞启深空",
    summary: "瑞启深空是一家微小卫星研发制造商。"
  };
  const previousTaxonomy = [
    ...taxonomy,
    { level1: "航空航天与低空经济", level2: ["卫星"] }
  ];
  const extendedTaxonomy = [
    ...previousTaxonomy,
    { level1: "量子科技", level2: ["量子计算"] }
  ];
  company.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(previousTaxonomy),
    categories: [{
      level1: "航空航天与低空经济",
      level2: "卫星",
      confidence: 0.97,
      reason: "主营微小卫星研发制造"
    }]
  };

  assert.deepEqual(getCompanyInvestmentCategoryPairs(company, extendedTaxonomy), [
    { level1: "航空航天与低空经济", level2: "卫星" }
  ]);
});

test("company category matcher ignores stale AI classifications", () => {
  const company = {
    title: "测试公司",
    summary: "测试公司是一家专注于 AI Agent 研发的平台。"
  };
  company.directoryCategoryClassification = {
    method: "ai",
    sourceSignature: "v1_stale",
    taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy),
    categories: [{ level1: "AI 与智能化", level2: "大模型", confidence: 0.99 }]
  };

  assert.deepEqual(getCompanyInvestmentCategoryPairs(company, taxonomy), [
    { level1: "AI 与智能化", level2: "AI Agent" }
  ]);
});

test("company category matcher honors authoritative unclassified decisions instead of keyword fallback", () => {
  const unclassifiedTaxonomy = [
    ...taxonomy,
    { level1: "其他", level2: ["未明确领域"] }
  ];
  const company = {
    title: "功能词公司",
    summary: "公司提供账户与钱包管理功能。"
  };
  company.directoryCategoryClassification = {
    method: "unclassified",
    sourceSignature: getCompanyDirectoryClassificationSignature(company),
    categories: [{ level1: "其他", level2: "未明确领域", confidence: 0, reason: "证据不足" }]
  };

  assert.deepEqual(getCompanyInvestmentCategoryPairs(company, unclassifiedTaxonomy), [
    { level1: "其他", level2: "未明确领域" }
  ]);
});

test("company category matcher excludes a full taxonomy listing from structured field evidence", () => {
  const listingTaxonomy = Array.from({ length: 4 }, (_, index) => ({
    level1: `一级${index + 1}`,
    level2: Array.from({ length: 3 }, (__, child) => `子类${index + 1}-${child + 1}`)
  }));
  const listing = listingTaxonomy
    .map((item) => `一级类目：${item.level1}；二级类目：${item.level2.join("、")}`)
    .join("\n");

  assert.equal(looksLikeCompanyTaxonomyListing(listing, listingTaxonomy), true);
  assert.deepEqual(getCompanyInvestmentCategoryPairs({
    title: "无明确主营公司",
    sections: { 投资领域: listing }
  }, listingTaxonomy), []);
});

test("company category matcher maps quantum-security products into the quantum directory", () => {
  const quantumTaxonomy = [{
    level1: "量子科技",
    level2: ["量子计算", "量子通信与安全", "量子精密测量与传感", "量子器件与基础设施"]
  }];
  const pairs = getCompanyInvestmentCategoryPairs({
    title: "问天量子",
    summary: "公司提供量子信息安全整体解决方案。",
    sections: {
      产品与服务: "产品包括量子随机数芯片、量子密码通信终端和网络安全控制软件。"
    }
  }, quantumTaxonomy);

  assert.deepEqual(pairs, [{ level1: "量子科技", level2: "量子通信与安全" }]);
});

test("company category matcher keeps data storage distinct from IT operations", () => {
  const enterpriseTaxonomy = [{
    level1: "企业服务",
    level2: ["IT 运维", "数据存储"]
  }];
  const pairs = getCompanyInvestmentCategoryPairs({
    title: "杉岩数据",
    summary: "公司主营软件定义存储、对象存储和统一存储产品及解决方案。"
  }, enterpriseTaxonomy);

  assert.deepEqual(pairs, [{ level1: "企业服务", level2: "数据存储" }]);
});

test("company classification signature ignores its generated investment field", () => {
  const company = {
    title: "稳定签名公司",
    summary: "主营智能船舶系统。",
    sections: { 核心业务: "提供船舶智能驾驶系统", 投资领域: "机器人 / 无人系统" },
    companyIntroData: { basicInfo: { 投资领域: "机器人 / 无人系统", 所属行业: "机器人" } }
  };
  const before = getCompanyDirectoryClassificationSignature(company);
  company.sections.投资领域 = "海洋与船舶科技 / 智能船舶";
  company.companyIntroData.basicInfo.投资领域 = "海洋与船舶科技 / 智能船舶";
  company.companyIntroData.basicInfo.所属行业 = "船舶";

  assert.equal(getCompanyDirectoryClassificationSignature(company), before);
  assert.match(before, /^v2_/);
});
