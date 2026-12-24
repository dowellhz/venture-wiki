const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryCompanyIntroRestoreService } = require("../entry/entry-company-intro-restore-service.js");

test("restoreStructuredCompanyIntro preserves compact company intro section", () => {
  const service = createEntryCompanyIntroRestoreService({
    normalizeWikiText: (value) => String(value || "").trim(),
    normalizeCompanyIntroText: (value) => String(value || "").trim(),
    normalizeSections: (_type, sections) => ({ ...(sections || {}) }),
    looksLikeCompanyOneLineIntro: (value) => String(value || "").length < 180,
    looksLikeCompanyIntroTemplateDump: (value) => /\d+\.\s*(一句话简介|公司基本信息|创始团队)/.test(String(value || "")),
    firstUsefulCompanyIntroSentence: () => ""
  });
  const compactIntro = "可灵AI是快手自研的多模态视频生成大模型体系，提供文生图、文生视频等AI创意生产力工具。";
  const entry = {
    id: "entry_test",
    title: "可灵AI",
    type: "公司",
    summary: "",
    companyIntro: "1. 一句话简介 可灵AI是快手自研的多模态视频生成大模型体系。 2. 公司基本信息 公司名称：可灵AI CEO：盖坤",
    companyIntroData: {
      basicInfo: { 公司名称: "可灵AI", CEO: "盖坤", 所属行业: "AI与智能化：AIGC" },
      foundingTeam: { content: "盖坤负责可灵AI。" },
      products: { content: compactIntro },
      businessModel: { content: "收入来自企业API和会员订阅。" },
      market: { content: "可灵AI处于AI视频生成第一梯队。" }
    },
    sections: {
      公司简介: compactIntro,
      CEO: "CEO为盖坤，清华大学博士，现任可灵AI CEO。"
    }
  };

  assert.equal(service.restoreStructuredCompanyIntro(entry), true);
  assert.equal(entry.sections.公司简介, compactIntro);
  assert.match(entry.companyIntro, /1\. 一句话简介/);
});

test("restoreStructuredCompanyIntro rebuilds truncated one-line intro from core business", () => {
  const service = createEntryCompanyIntroRestoreService({
    normalizeWikiText: (value) => String(value || "").trim(),
    normalizeCompanyIntroText: (value) => String(value || "").trim(),
    normalizeSections: (_type, sections) => ({ ...(sections || {}) }),
    looksLikeCompanyOneLineIntro: (value) => /^可灵AI是快手自研/.test(String(value || "")),
    looksLikeCompanyIntroTemplateDump: (value) => /\d+\.\s*(一句话简介|公司基本信息|创始团队)/.test(String(value || "")),
    firstUsefulCompanyIntroSentence: (value) => {
      const text = String(value || "").trim();
      if (/^可灵AI是快手自研/.test(text)) return text.split("。")[0] + "。";
      return "";
    }
  });
  const core = "可灵AI是快手自研的多模态视频生成大模型体系，提供AI生成图片、视频、短片短剧等内容。 产品从1.0演进至3.0 Omni。";
  const entry = {
    id: "entry_test",
    title: "可灵AI",
    type: "公司",
    summary: "",
    companyIntro: "",
    companyIntroData: {
      basicInfo: { 公司名称: "可灵AI", CEO: "盖坤" },
      foundingTeam: { content: "盖坤负责可灵AI。" },
      products: { content: core },
      businessModel: { content: "收入来自企业API和会员订阅。" },
      market: { content: "可灵AI处于AI视频生成第一梯队。" }
    },
    sections: {
      公司简介: "主营业务进展：可灵AI是快手自研的多模态视频生成大模型体系，提供文生图、文生视频等AI创意生产力工具，产品从1.",
      核心业务: core
    }
  };

  assert.equal(service.restoreStructuredCompanyIntro(entry), true);
  assert.equal(entry.sections.公司简介, "可灵AI是快手自研的多模态视频生成大模型体系，提供AI生成图片、视频、短片短剧等内容。");
  assert.equal(entry.companyIntroData.oneLine.content, entry.sections.公司简介);
});

test("integrity-only regeneration cleanup repairs polluted summary without removing products", () => {
  const clean = "菲欧科技是一家研发和生产各类压力传感器的高新技术制造公司。";
  const polluted = "高管 执行董事 李金成 监事 历史股东 融资次数 1 专利数量 3 公司简介 无锡菲欧科技有限公司是一家压力传感器研发制造公司。";
  const service = createEntryCompanyIntroRestoreService({
    normalizeWikiText: (value) => String(value || "").trim(),
    normalizeCompanyIntroText: (value) => String(value || "").trim(),
    normalizeSections: (_type, sections) => ({ ...(sections || {}) }),
    looksLikeCompanyOneLineIntro: (value) => /是一家/.test(String(value || "")),
    looksLikeCompanyIntroTemplateDump: () => false,
    firstUsefulCompanyIntroSentence: (value) => String(value || "").trim(),
    sanitizePublishedCompanySummary: ({ summary }) => summary === polluted ? clean : summary
  });
  const entry = {
    id: "entry_feiou",
    title: "菲欧科技",
    type: "公司",
    summary: polluted,
    companyIntro: polluted,
    companyIntroData: {
      oneLine: { content: polluted },
      positioning: { content: clean },
      products: { content: "军事级压力传感器、胎压监测传感器、绝对压力传感器和压差传感器。" },
      businessModel: { content: "通过压力传感器产品销售获得收入。" },
      market: { content: "面向工业、汽车、消费电子和军事应用。" }
    },
    sections: {
      公司简介: clean,
      公司定位: clean,
      产品与服务: "军事级压力传感器、胎压监测传感器、绝对压力传感器和压差传感器。"
    }
  };
  const state = { entries: [entry] };

  service.sanitizePublishedCompanyIntroAfterRegeneration(
    state,
    entry.id,
    { integrityOnly: true }
  );

  assert.equal(entry.summary, clean);
  assert.equal(entry.companyIntroData.oneLine.content, clean);
  assert.match(entry.companyIntro, /军事级压力传感器/);
  assert.match(entry.sections.产品与服务, /胎压监测传感器/);
});
