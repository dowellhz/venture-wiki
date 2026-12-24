const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryCompanySummaryGuard } = require("../entry/entry-company-summary-guard.js");

function normalizeWikiText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

test("company summary guard rejects internal pre-extract instruction leaks", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const leaked = "有证据的栏目不得写无证据。 ### Wiki栏目预摘录/公司简介 【公司简介】可确认信息，需补充材料或人工核验。";
  const summary = guard.buildSafeRegenerationSummary({
    entry: { summary: "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。" },
    analysis: { summary: leaked },
    selectedSections: {}
  });

  assert.equal(summary, "阶跃星辰是一家面向企业和开发者提供多模态大模型服务的人工智能公司。");
  assert.equal(guard.looksLikeInternalInstructionLeak(leaked), true);
  assert.equal(guard.isUsableGeneratedSummary(leaked), false);
});

test("company summary guard validates generated summaries defensively", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  for (const value of ["", "short", "......", "来源编号：S1", "browser-local://file", "当前文件未解析", "以下为系统按字段生成或更新 sections"]) {
    assert.equal(guard.isUsableGeneratedSummary(value), false, value);
  }
  assert.equal(guard.isUsableGeneratedSummary("Acme provides enterprise software products."), true);
  assert.equal(guard.isUsableGeneratedSummary("阶跃星辰是一家人工智能公司。"), true);
});

test("company summary guard detects company-intro template dumps", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  assert.equal(guard.looksLikeCompanyIntroTemplateDump(""), false);
  assert.equal(guard.looksLikeCompanyIntroTemplateDump("1. 一句话简介 Acme 2. 公司基本信息 成立于2020年"), true);
  assert.equal(guard.looksLikeCompanyIntroTemplateDump("2. 创始团队：Alice"), true);
  assert.equal(guard.looksLikeCompanyIntroTemplateDump("公司名称：Acme 成立时间：2020年 CEO：Alice"), true);
  assert.equal(guard.looksLikeCompanyIntroTemplateDump(`1. 公司定位 ${"long text ".repeat(40)}`), true);
  assert.equal(guard.looksLikeCompanyIntroTemplateDump("Acme是一家企业软件公司。"), false);
  assert.equal(guard.looksLikeCompanyIntroTemplateDump("。。 8. 市场与行业 Chai Discovery是一家AI驱动药物发现公司。"), true);
});

test("company summary guard selects the first safe regeneration candidate", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  assert.equal(guard.buildSafeRegenerationSummary({
    analysis: { summary: "来源编号：S1" },
    entry: { summary: "Acme是一家为企业提供数据平台的软件公司。" },
    selectedSections: { 公司简介: "Fallback" }
  }), "Acme是一家为企业提供数据平台的软件公司。");
  const long = `Acme是一家企业软件公司，${"提供分析产品和服务".repeat(30)}。`;
  assert.equal(guard.buildSafeRegenerationSummary({ analysis: { summary: long } }).length, 160);
  assert.equal(guard.buildSafeRegenerationSummary({ analysis: {}, entry: {}, selectedSections: {} }), "");
});

test("company summary guard prefers newly generated business definition over an old same-company fragment", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const summary = guard.buildSafeRegenerationSummary({
    entry: {
      title: "Candid Health",
      summary: "平台收获大量头部医疗机构认可，如今已成为核心平台。"
    },
    analysis: {},
    selectedSections: {
      公司简介: "Candid Health是一家面向医疗服务提供商的AI收入周期管理平台。"
    }
  });

  assert.equal(summary, "Candid Health是一家面向医疗服务提供商的AI收入周期管理平台。");
});

test("company summary guard builds a safe company summary section from fallbacks", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const current = "Acme是一家面向企业提供数据分析平台的软件公司。";
  assert.equal(guard.buildSafeCompanySummarySection({ current }), current);
  const fromIntro = guard.buildSafeCompanySummarySection({
    current: "来源编号：S1",
    companyIntro: "1. 一句话简介\nAcme是一家面向企业提供数据分析平台的软件公司。\n\n2. 公司基本信息\n成立于2020年"
  });
  assert.equal(fromIntro, current);
  assert.equal(guard.buildSafeCompanySummarySection({ current: "bad", summary: current }), current);
  assert.equal(guard.buildSafeCompanySummarySection({ current: "bad", sections: { 核心业务: `${current} 第二句。` } }), current);
  assert.equal(guard.buildSafeCompanySummarySection({ current: "bad" }), "bad");
});

test("company summary guard recognizes one-line introductions", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  for (const value of [
    "Acme是一家面向企业提供数据平台的软件公司。",
    "Acme专注于为客户提供机器人解决方案。",
    "Acme是智能分析平台，为企业客户提供决策支持。",
    "Acme提供数据产品并推出分析服务。"
  ]) assert.equal(guard.looksLikeCompanyOneLineIntro(value), true, value);
  assert.equal(guard.looksLikeCompanyOneLineIntro(""), false);
  assert.equal(guard.looksLikeCompanyOneLineIntro("内容太短"), false);
  assert.equal(guard.looksLikeCompanyOneLineIntro("这是一段普通新闻描述，没有公司定义。"), false);
  assert.equal(guard.isUsableCompanySummarySection("x".repeat(221)), false);
});

test("company summary guard extracts useful intro and sentence boundaries", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const intro = "1、 一句话简介\nAcme是一家企业软件公司，为客户提供数据服务。\n\n2、 公司基本信息\n成立于2020年";
  assert.match(guard.extractCompanyIntroOneLine(intro), /^Acme是一家企业软件公司/);
  assert.equal(guard.extractCompanyIntroOneLine("no module"), "");
  assert.equal(guard.firstUsefulSentence("来源编号：S1。Acme是一家企业软件公司。"), "Acme是一家企业软件公司。");
  assert.equal(guard.firstUsefulSentence(""), "");
  assert.equal(guard.firstUsefulCompanyIntroSentence("普通新闻内容。"), "");
  assert.equal(guard.firstUsefulCompanyIntroSentence("Acme是一家企业软件公司，为客户提供数据服务。"), "Acme是一家企业软件公司，为客户提供数据服务。");
});

test("company summary guard detects financing headlines and preserves definitions first", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  assert.equal(guard.looksLikeFinancingNewsSummary("Acme完成1亿元融资，本轮融资由Fund领投。", { title: "Acme" }), true);
  assert.equal(guard.looksLikeFinancingNewsSummary("Acme是一家企业软件公司，近日完成1亿元融资。", { title: "Acme" }), false);
  assert.equal(guard.looksLikeFinancingNewsSummary("Acme完成融资，是一家企业软件公司。", { title: "Acme" }), true);
  assert.equal(guard.looksLikeFinancingNewsSummary("Acme发布新产品。", { title: "Acme" }), false);
  assert.equal(guard.looksLikeFinancingNewsSummary(""), false);
});

test("company summary guard detects website chains and source metadata", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  assert.equal(guard.looksLikeWebsiteTitleChainSummary("Acme - 公司介绍 | Acme官网", { title: "Acme" }), true);
  assert.equal(guard.looksLikeWebsiteTitleChainSummary("公司介绍 - Acme官方网站", { title: "Acme" }), true);
  assert.equal(guard.looksLikeWebsiteTitleChainSummary("官网 | 产品中心 | 联系我们", { title: "Acme" }), true);
  assert.equal(guard.looksLikeWebsiteTitleChainSummary("铌奥光电 公司详情 公司简介 公司简介 江苏铌奥光电科技有限公司是一家光电芯片企业。", { title: "铌奥光电" }), true);
  assert.equal(guard.looksLikeWebsiteTitleChainSummary("# 铌奥光电 公司详情 公司简介 公司简介 江苏铌奥光电科技有限公司是一家光电芯片企业。", { title: "铌奥光电" }), true);
  assert.equal(guard.looksLikeWebsiteTitleChainSummary("Acme是一家企业软件公司。", { title: "Acme" }), false);
  assert.equal(guard.looksLikeWebsiteTitleChainSummary(""), false);
  assert.equal(guard.looksLikeSourceMetadataSummary("source: https://example.test"), true);
  assert.equal(guard.looksLikeSourceMetadataSummary("file:///tmp/report.pdf"), true);
  assert.equal(guard.looksLikeSourceMetadataSummary("Acme是一家提供PDF工具的软件公司。"), false);
  assert.equal(guard.looksLikeSourceMetadataSummary(""), false);
});

test("company summary guard sanitizes polluted published summaries", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const clean = "Acme是一家面向企业提供数据平台的软件公司。";
  assert.equal(guard.sanitizePublishedCompanySummary({ title: "Acme", summary: clean }), clean);
  assert.equal(guard.sanitizePublishedCompanySummary({
    title: "Acme",
    summary: "Acme完成1亿元融资，本轮融资由Fund领投。",
    companyIntroData: { oneLine: { content: clean } }
  }), clean);
  assert.equal(guard.sanitizePublishedCompanySummary({
    title: "Acme",
    summary: "来源：browser-local://file",
    sections: { 公司简介: "来源编号：S1", 核心业务: clean }
  }), clean);
  assert.equal(guard.sanitizePublishedCompanySummary({ title: "Acme", summary: "来源：file.pdf" }), "来源：file.pdf");
  assert.equal(guard.firstUsefulCompanyEncyclopedicSummary("Acme完成1亿元融资。", { title: "Acme" }), "");
});

test("company summary guard replaces another entity appendix with the target business definition", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const polluted = "FiSee AI关于林川创投：林川创投（江西）有限公司专注早期科技投资，聚焦新一代信息技术和智能制造领域。";
  const clean = "FiSee AI是一家面向科研人员和公众提供学术检索服务的人工智能公司。";

  assert.equal(guard.looksLikeNonEncyclopedicCompanySummary(polluted, { title: "FiSee AI" }), true);
  assert.equal(guard.sanitizePublishedCompanySummary({
    title: "FiSee AI",
    summary: polluted,
    companyIntroData: { oneLine: { content: polluted } },
    sections: {
      公司简介: polluted,
      核心业务: clean,
      本轮融资: "林川创投参与FiSee AI的A+轮融资。"
    }
  }), clean);
});

test("company summary guard replaces Chai-style section and truncation pollution", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const polluted = "。。 8. 市场与行业 Chai Discovery是一家AI驱动药物发现公司，被描述为结构生物学和AI药物设计先驱。 公司...";
  const clean = "Chai Discovery是一家通过AI模型进行分子结构预测和从头药物设计的生物技术公司。";

  assert.equal(guard.isUsableGeneratedSummary(polluted), false);
  assert.equal(guard.looksLikeNonEncyclopedicCompanySummary(polluted, { title: "Chai Discovery" }), true);
  assert.equal(guard.buildSafeRegenerationSummary({
    analysis: { summary: polluted },
    entry: { summary: clean }
  }), clean);
  assert.equal(guard.sanitizePublishedCompanySummary({
    title: "Chai Discovery",
    summary: polluted,
    companyIntro: `1. 一句话简介\n${clean}\n\n2. 公司基本信息\n公司名称：Chai Discovery`,
    companyIntroData: { oneLine: { content: polluted } },
    sections: { 公司简介: polluted, 核心业务: clean }
  }), clean);
});

test("company summary guard rejects crawled page chrome embedded before a company definition", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const polluted = "INMOTION乐行天下com/编辑维护8532项目简介INMOTION SCV乐行体感车是一个智能出行交通工具。";
  const clean = "INMOTION乐行天下是一家研发和销售智能体感车的消费电子公司。";

  assert.equal(guard.isUsableGeneratedSummary(polluted), false);
  assert.equal(guard.looksLikeNonEncyclopedicCompanySummary(polluted, { title: "INMOTION乐行天下" }), true);
  assert.equal(guard.buildSafeRegenerationSummary({
    analysis: { summary: polluted },
    selectedSections: { 公司简介: clean }
  }), clean);
});

test("company summary guard rejects entity profile labels before a company definition", () => {
  const guard = createEntryCompanySummaryGuard({ normalizeWikiText });
  const polluted = "57% 高管 执行董事 李金成 监事 历史股东 常州星熠管理咨询有限公司 融资次数 1 专利数量 3 公司简介 无锡菲欧科技有限公司是一家压力传感器研发制造公司。";
  const clean = "菲欧科技是一家研发和生产各类压力传感器的高新技术制造公司。";

  assert.equal(guard.isUsableGeneratedSummary(polluted), false);
  assert.equal(guard.looksLikeNonEncyclopedicCompanySummary(polluted, { title: "菲欧科技" }), true);
  assert.equal(guard.sanitizePublishedCompanySummary({
    title: "菲欧科技",
    summary: polluted,
    sections: { 公司定位: clean, 核心业务: clean }
  }), clean);
});
