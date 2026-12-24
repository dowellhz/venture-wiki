const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mergeProtectedSections,
  decideTextUpdate,
  isLikelyPersonName,
  isLikelyCeoFieldValue,
  isOverBroadInvestmentField,
  isFocusedInvestmentField,
  isFinancingOnlyFinancialText,
  hasMarkdownTable,
  isLanguageCleanupUpgrade,
  isPollutedCurrentCleanIncomingUpgrade,
  normalizeValidatedClearSections,
  summarizeRejectedDecisions
} = require("../quality/field-update-guard.js");

test("field guard keeps existing useful value when incoming has no evidence", () => {
  const result = mergeProtectedSections(
    { 财务与经营数据: "2025 年收入 1 亿元。" },
    { 财务与经营数据: "当前来源未找到相关可确认信息，需补充材料或人工核验。" }
  );

  assert.equal(result.sections.财务与经营数据, "2025 年收入 1 亿元。");
  assert.equal(result.decisions[0].action, "reject");
  assert.equal(result.decisions[0].reason, "incoming_missing");
});

test("field guard applies only allowlisted validated section clearances", () => {
  const result = mergeProtectedSections(
    {
      财务与经营数据: "Mirendil 完成 2 亿美元种子轮融资。",
      核心业务: "AI 科研平台"
    },
    {},
    {
      clearSections: ["财务与经营数据", "核心业务", "未知字段"]
    }
  );

  assert.equal(result.sections.财务与经营数据, undefined);
  assert.equal(result.sections.核心业务, "AI 科研平台");
  assert.equal(result.decisions[0].action, "accept");
  assert.equal(result.decisions[0].reason, "validated_clear");
  assert.deepEqual(
    normalizeValidatedClearSections(["财务与经营数据", "核心业务", "财务与经营数据"]),
    ["财务与经营数据"]
  );
});

test("field guard clears financing-only legacy finance when regeneration has no replacement", () => {
  const result = mergeProtectedSections(
    {
      财务与经营数据: "Mirendil 于 2025 年 6 月完成 2 亿美元种子轮融资，估值 10 亿美元。",
      核心业务: "AI 科研平台"
    },
    {}
  );

  assert.equal(isFinancingOnlyFinancialText("完成 2 亿美元种子轮融资，估值 10 亿美元。"), true);
  assert.equal(result.sections.财务与经营数据, undefined);
  assert.equal(result.sections.核心业务, "AI 科研平台");
  assert.equal(result.decisions[0].action, "accept");
  assert.equal(result.decisions[0].reason, "invalid_existing_financial_clear");
});

test("field guard validates incoming content before accepting a previously empty field", () => {
  const financial = mergeProtectedSections(
    {},
    { 财务与经营数据: "完成 2 亿美元种子轮融资，估值 10 亿美元。" }
  );
  const ceo = mergeProtectedSections({}, { CEO: "公司成立于 2025 年并从事 AI 研发。" });

  assert.equal(financial.sections.财务与经营数据, undefined);
  assert.equal(financial.decisions[0].reason, "financial_contains_financing_only");
  assert.equal(ceo.sections.CEO, undefined);
  assert.equal(ceo.decisions[0].reason, "invalid_ceo_value");
});

test("field guard blocks table section regression to plain prose", () => {
  const current = [
    "| 年份 | 营收 | 净利润 |",
    "| --- | --- | --- |",
    "| 2025年 | 1亿元 | 1000万元 |"
  ].join("\n");
  const result = mergeProtectedSections(
    { 财务与经营数据: current },
    { 财务与经营数据: "公司财务情况良好，公开资料披露收入增长。" }
  );

  assert.equal(result.sections.财务与经营数据, current);
  assert.equal(result.decisions[0].reason, "table_regression");
});

test("field guard rejects invalid CEO sentence and accepts names", () => {
  const result = mergeProtectedSections(
    { CEO: "王强" },
    { CEO: "2018年创立，公司专注于芯片研发。" }
  );

  assert.equal(result.sections.CEO, "王强");
  assert.equal(result.decisions[0].reason, "invalid_ceo_value");
  assert.equal(isLikelyPersonName("戴若犁博"), true);
  assert.equal(isLikelyPersonName("年创立"), false);
});

test("field guard accepts CEO biography prose over short existing name", () => {
  const incoming = "盖坤，清华博士，拥有阿里、快手双重AI研发履历，2020年加入快手，负责社区推荐、视觉大模型研发，现任可灵AI首席执行官。";
  const result = mergeProtectedSections({ CEO: "盖坤" }, { CEO: incoming });

  assert.equal(isLikelyCeoFieldValue(incoming), true);
  assert.equal(result.sections.CEO, incoming);
  assert.equal(result.decisions[0].reason, "accepted");
});

test("field guard accepts compact company intro over previous full intro template dump", () => {
  const current = [
    "1. 一句话简介 可灵AI是快手自研的多模态视频生成大模型体系。",
    "2. 公司基本信息 公司名称：可灵AI CEO：盖坤 所属行业：AI与智能化：AIGC 公司阶段：Pre-IPO",
    "3. 创始团队 可灵AI董事长由程一笑担任。"
  ].join(" ");
  const incoming = "可灵AI是快手自研的多模态视频生成大模型体系，提供文生图、文生视频、图生视频等AI创意生产力工具。";
  const result = mergeProtectedSections({ 公司简介: current }, { 公司简介: incoming });

  assert.equal(result.sections.公司简介, incoming);
  assert.equal(result.decisions[0].reason, "company_intro_template_cleanup");
});

test("field guard prevents over-broad investment field regressions", () => {
  const focused = "一级类目：AI 与智能化； 二级类目：大模型";
  const broad = "一级类目：文娱与内容； 二级类目：内容平台、影视 一级类目：AI 与智能化； 二级类目：大模型 一级类目：金融科技； 二级类目：支付";

  assert.equal(isFocusedInvestmentField(focused), true);
  assert.equal(isOverBroadInvestmentField(broad), true);

  const reject = mergeProtectedSections({ 投资领域: focused }, { 投资领域: broad });
  assert.equal(reject.sections.投资领域, focused);
  assert.equal(reject.decisions[0].reason, "investment_field_overbroad");

  const accept = mergeProtectedSections({ 投资领域: broad }, { 投资领域: focused });
  assert.equal(accept.sections.投资领域, focused);
  assert.equal(accept.decisions[0].reason, "investment_field_focus_upgrade");
});

test("field guard rejects obvious content shrink on long text fields", () => {
  const current = "公司围绕高性能通用机器人开展研发、生产与销售，形成涵盖机器人本体、核心智能算法、具身智能及核心部组件的自研自产体系。产品矩阵包括人形机器人、四足机器人，以及关节模组、灵巧手、协作机械臂、感知传感器等机器人组件。";
  const incoming = "公司是一家机器人公司。";
  const result = decideTextUpdate("公司介绍", current, incoming, { minCurrentLength: 80, minLengthRatio: 0.5 });

  assert.equal(result.value, current);
  assert.equal(result.decision.reason, "content_shrink");
});

test("field guard accepts shorter Chinese cleanup over English-heavy existing text", () => {
  const current = "Recce Pharmaceuticals is a biotechnology company developing a new class of synthetic anti-infectives with broad-spectrum activity to address antibiotic-resistant superbugs and emerging viral pathogens. Its lead candidate RECCE 327 is an intravenous and topical therapy for serious bacterial infections.";
  const incoming = "Recce Pharmaceuticals是一家开发新型合成抗感染药物的生物技术公司，核心候选药物RECCE 327用于治疗严重细菌感染。";
  const result = decideTextUpdate("公司介绍", current, incoming, { minCurrentLength: 80, minLengthRatio: 0.5 });

  assert.equal(isLanguageCleanupUpgrade(current, incoming), true);
  assert.equal(result.value, incoming);
  assert.equal(result.decision.reason, "language_cleanup_upgrade");
});

test("field guard accepts Chinese section cleanup over English-heavy current section", () => {
  const current = "Recce Pharmaceuticals is a drug development and commercialization company. It generates revenue primarily through the sale of antibiotic drugs. The company has an in-house manufacturing capability and a robust patent portfolio extending to 2041.";
  const incoming = "公司目前处于临床阶段，尚未实现商业化营收。潜在收入模式包括产品上市后的销售或合作伙伴授权。";
  const result = mergeProtectedSections({ 商业模式: current }, { 商业模式: incoming });

  assert.equal(result.sections.商业模式, incoming);
  assert.equal(result.decisions[0].reason, "language_cleanup_upgrade");
});

test("field guard accepts Chinese CEO prose over English-heavy CEO sentence", () => {
  const current = "James Graham is the Chief Executive Officer of Recce Pharmaceuticals.";
  const incoming = "James Graham是Recce Pharmaceuticals的首席执行官。";
  const result = mergeProtectedSections({ CEO: current }, { CEO: incoming });

  assert.equal(result.sections.CEO, incoming);
  assert.equal(result.decisions[0].reason, "language_cleanup_upgrade");
});

test("field guard recognizes loose markdown table rows and summarizes rejects", () => {
  const current = "| 年份 | 营收 |\n\n| --- | --- |\n\n| 2025年 | 1亿元 |";
  const result = mergeProtectedSections(
    { 财务与经营数据: current, CEO: "张三" },
    { 财务与经营数据: "收入增长。", CEO: "公司创立于2020年" }
  );

  assert.equal(hasMarkdownTable(current), true);
  assert.deepEqual(summarizeRejectedDecisions(result.decisions), [
    "财务与经营数据:table_regression",
    "CEO:invalid_ceo_value"
  ]);
});

test("field guard blocks cross-field financing and financial pollution", () => {
  const financial = mergeProtectedSections(
    { 财务与经营数据: "2025年收入1亿元。" },
    { 财务与经营数据: "A轮融资金额1亿元，投资方包括示例创投。" }
  );
  const history = mergeProtectedSections(
    { 融资历史: "2024年｜A轮｜投资方：示例创投" },
    { 融资历史: "本轮融资拟用于研发和市场拓展。" }
  );
  const currentRound = mergeProtectedSections(
    { 本轮融资: "2025年｜B轮｜投资方：红杉" },
    { 本轮融资: "历史融资包括天使轮和A轮，累计融资2亿元。" }
  );

  assert.equal(financial.decisions[0].reason, "financial_contains_financing_only");
  assert.equal(history.decisions[0].reason, "financing_history_current_round_mix");
  assert.equal(currentRound.decisions[0].reason, "current_round_history_mix");
});

test("field guard blocks cross-section heading dumps in financial field", () => {
  const result = mergeProtectedSections(
    { 财务与经营数据: "公司自首款产品上线后实现持续盈利。" },
    {
      财务与经营数据: [
        "商业模式 ## 投资领域 AI与智能化：AI应用",
        "## 本轮融资 | 时间 | 轮次 | 金额 | 投资方 |",
        "## 核心业务 逸文科技主要从事AR眼镜研发。",
        "## 近期动态 2026年7月完成Pre-B轮融资。"
      ].join(" ")
    }
  );

  assert.equal(result.decisions[0].reason, "cross_section_heading_dump");
  assert.equal(result.sections.财务与经营数据, "公司自首款产品上线后实现持续盈利。");
});

test("field guard blocks cross-section heading dumps in moat and competition fields", () => {
  const result = mergeProtectedSections({}, {
    技术与产品壁垒: "风险与问题 ## 技术与产品壁垒 ## 财务与经营数据 ## 竞争格局与差异化。",
    竞争格局与差异化: "差异化在于AI筛查。 竞争对手 ## 经营进展 获得种子轮融资。 风险与问题 ## 技术与产品壁垒。"
  });

  assert.deepEqual(summarizeRejectedDecisions(result.decisions), [
    "技术与产品壁垒:cross_section_heading_dump",
    "竞争格局与差异化:cross_section_heading_dump"
  ]);
  assert.equal(Object.hasOwn(result.sections, "技术与产品壁垒"), false);
  assert.equal(Object.hasOwn(result.sections, "竞争格局与差异化"), false);
});

test("field guard blocks plain-text section labels without markdown markers", () => {
  const result = mergeProtectedSections({
    技术与产品壁垒: "原壁垒内容包含材料工艺、量产验证和客户认证。",
    竞争格局与差异化: "原竞争内容说明直接竞品和国产替代边界。"
  }, {
    技术与产品壁垒: "商业模式 公司收入来自材料销售和定制服务。 7. 商业模式 公司还提供精密模切代工。 技术与产品壁垒 公司具有陶瓷纤维提纯能力。",
    竞争格局与差异化: "竞争对手 公司产品直接对标外资品牌。"
  });

  assert.deepEqual(summarizeRejectedDecisions(result.decisions), [
    "技术与产品壁垒:cross_section_heading_dump",
    "竞争格局与差异化:cross_section_heading_dump"
  ]);
  assert.match(result.sections.技术与产品壁垒, /原壁垒内容/);
  assert.match(result.sections.竞争格局与差异化, /原竞争内容/);
});

test("field guard replaces polluted current financial field with clean shorter incoming value", () => {
  const current = [
    "商业模式 ## 投资领域 AI与智能化：AI应用",
    "## 本轮融资 | 时间 | 轮次 | 金额 | 投资方 |",
    "## 核心业务 逸文科技主要从事AR眼镜研发。",
    "## 融资历史 | 时间 | 轮次 | 金额 |",
    "## 近期动态 完成Pre-B轮融资。"
  ].join(" ");
  const incoming = [
    "经营指标",
    "| 指标 | 数据 |",
    "| --- | --- |",
    "| 海外销量（截至2026年7月） | 数十万台 |",
    "| 盈利状态 | 持续盈利 |"
  ].join("\n");
  const result = mergeProtectedSections(
    { 财务与经营数据: current },
    { 财务与经营数据: incoming }
  );

  assert.equal(isPollutedCurrentCleanIncomingUpgrade("财务与经营数据", current, incoming), true);
  assert.equal(result.decisions[0].action, "accept");
  assert.equal(result.decisions[0].reason, "current_cross_section_pollution_cleanup");
  assert.equal(result.sections.财务与经营数据, incoming);
});

test("field guard blocks structured financial regression", () => {
  const currentStructured = {
    财务与经营数据: {
      kind: "financialData",
      tables: [{
        title: "收入与利润",
        headers: ["指标", "2023年", "2024年"],
        rows: [["收入", "166,841", "172,484"]]
      }]
    }
  };
  const result = mergeProtectedSections(
    { 财务与经营数据: "| 指标 | 2023年 | 2024年 |\n| --- | --- | --- |\n| 收入 | 166,841 | 172,484 |" },
    { 财务与经营数据: "公司收入持续增长。" },
    { currentFormatted: currentStructured, incomingFormatted: {} }
  );

  assert.equal(result.decisions[0].reason, "structured_financial_regression");
});
