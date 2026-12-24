"use strict";

const LENS_LABELS = Object.freeze({
  technology_value_chain: "技术栈与价值链迁移",
  customer_budget_procurement: "客户需求与采购预算",
  commercialization_unit_economics: "商业化与单位经济性",
  technology_maturity: "技术成熟度与产品可用性",
  capital_intensity_supply_chain: "资本密集度与供应链",
  strategic_investor_validation: "战略投资方与产业验证",
  competition_moat: "竞争拥挤度与可持续壁垒",
  regulation_payment: "政策、监管与支付体系",
  valuation_exit_cycle: "估值、退出和资本周期"
});

function formatInvestmentThemesForPrompt(analysis = {}) {
  const themes = Array.isArray(analysis?.themes) ? analysis.themes : [];
  const candidates = Array.isArray(analysis?.insightCandidates) ? analysis.insightCandidates : themes;
  if (!themes.length) return (analysis?.warnings || []).join("；");
  return [
    "## 固定投资分析框架",
    `- 框架版本：${analysis.frameworkId || "vc-financing-analysis-v1"}`,
    `- 报告周期：${analysis.reportKind || "weekly"}`,
    `- 历史基线：${analysis.hasHistoricalBaseline ? "已提供" : "未提供，不得把单期共性升级为长期趋势"}`,
    `- 允许结论强度：${analysis.sampleAssessment?.allowedConclusionStrength || "low"}`,
    `- 数据限制：${formatList(analysis.sampleAssessment?.dataLimitations, "无额外说明")}`,
    `- 样本扭曲：${formatList(analysis.sampleAssessment?.distortions, "未识别")}`,
    `- insight 候选：${analysis.insightQuality?.candidateCount ?? candidates.length} 条；优先验证：${analysis.insightQuality?.selectedCount ?? themes.length} 条；平均评分：${analysis.insightQuality?.averageSelectedScore ?? "未评分"}/5`,
    "",
    "## 资本结构规划",
    `- 轮次结构：${analysis.capitalStructure?.stagePattern || "待分析"}`,
    `- 金额结构：${analysis.capitalStructure?.amountPattern || "待分析"}`,
    `- 地区结构：${analysis.capitalStructure?.geographyPattern || "待分析"}`,
    `- 投资方结构：${analysis.capitalStructure?.investorPattern || "待分析"}`,
    `- 结构解释：${analysis.capitalStructure?.interpretation || "待分析"}`,
    "",
    "## 本期选择的动态分析视角",
    ...(analysis.selectedLenses || []).map((lens) => (
      `- ${LENS_LABELS[lens.id] || lens.id}：${lens.reason || "由事件共性触发"}；所需证据：${formatList(lens.requiredEvidence, "待行业研究")}`
    )),
    "",
    "## 候选 insight 池",
    "- 以下内容全部属于 analysis 假设，不是确定融资事实。逐条检索验证后选择 3—5 条最有信息增量的判断写入报告。",
    "- 低分、反共识或证据暂弱的候选不得仅因不确定而删除；优先补充证据、降低确定性并写明证伪条件。",
    ...candidates.map(formatInsightCandidate),
    "",
    "## 结构化评分优先选择的 insight",
    ...themes.flatMap((theme, index) => formatTheme(theme, index))
  ].join("\n");
}

function formatInsightCandidate(theme = {}, index = 0) {
  const quality = theme.qualityAssessment || {};
  return [
    `- 候选 ${index + 1}｜${theme.name || "未命名"}｜${theme.selected ? "优先验证" : "备选"}｜综合评分 ${quality.overall ?? "未评分"}/5`,
    `  - 观察：${theme.observation || theme.sharedPattern || "待研究"}`,
    `  - 解释：${theme.interpretation || theme.oneSentenceThesis || "待研究"}`,
    `  - 价值捕获：${theme.valueCapture || theme.commercialMechanism || "待研究"}`,
    `  - 投资含义：${theme.investorImplication || "待研究"}`,
    `  - 证伪条件：${formatList(theme.invalidationConditions, "待研究")}`,
    `  - 证据事件：${formatList(theme.eventIds, "无")}`,
    `  - 分项评分：新颖性 ${quality.novelty ?? "-"}；推理 ${quality.reasoningCompleteness ?? "-"}；投资相关性 ${quality.investmentRelevance ?? "-"}；跨事件 ${quality.crossEventSynthesis ?? "-"}；可证伪性 ${quality.falsifiability ?? "-"}`
  ].join("\n");
}

function formatTheme(theme = {}, index = 0) {
  return [
    `## 投资主题 ${index + 1}: ${theme.name || "未命名主题"}`,
    `- 信号类型：${theme.signalType || "uncertain"}`,
    `- 证据等级：${theme.evidenceLevel || "sample"}`,
    `- 成熟度：${theme.maturity || "uncertain"}`,
    `- 置信度：${Number(theme.confidence || 0)}`,
    `- 主张类型：${theme.claimScope || "analysis"}（分析判断，不冒充融资事实）`,
    `- insight 综合评分：${theme.qualityAssessment?.overall ?? "未评分"}/5`,
    `- 证据事件ID：${formatList(theme.eventIds, "无")}`,
    `- 证据公司：${formatList(theme.companyNames, "无")}`,
    `- 共性维度：${formatList(theme.commonalityDimensions, "未标注")}`,
    `- 融资共性：${theme.sharedPattern || "待分析"}`,
    `- 一句话论点：${theme.oneSentenceThesis || theme.trendInterpretation || "待分析"}`,
    `- 历史比较：${theme.historicalComparison || "缺少历史基线，不得升级为持续趋势"}`,
    `- 相对上期：${formatPriorThesisStatus(theme.priorThesisStatus)}${theme.priorThemeName ? `（对应：${theme.priorThemeName}）` : ""}；${theme.confidenceChange || "未提供置信度变化依据"}`,
    `- 因果链：${formatList(theme.causalChain || theme.whyNowHypotheses, "待行业研究")}`,
    `- 商业机制：${theme.commercialMechanism || "待行业研究"}`,
    `- 价值捕获：${theme.valueCapture || "待行业研究"}`,
    `- 潜在赢家形态：${theme.winnerArchetype || "待行业研究"}`,
    `- 可能壁垒：${formatList(theme.potentialMoats, "证据不足")}`,
    `- 投资含义：${theme.investorImplication || "待研究"}`,
    `- 反向证据：${formatList(theme.counterEvidence || theme.counterSignals, "待研究")}`,
    `- 证伪条件：${formatList(theme.invalidationConditions, "待研究")}`,
    `- 行业研究问题：${formatList(theme.industryResearchQuestions, "见下列定向研究问题")}`,
    `- 定义研究：${formatQuestions(theme.researchBrief?.definitionQuestions)}`,
    `- 需求研究：${formatQuestions(theme.researchBrief?.demandQuestions)}`,
    `- 价值链研究：${formatQuestions(theme.researchBrief?.valueChainQuestions)}`,
    `- 商业化研究：${formatQuestions(theme.researchBrief?.commercializationQuestions)}`,
    `- 竞争研究：${formatQuestions(theme.researchBrief?.competitionQuestions)}`,
    `- 优先来源：${formatList(theme.researchBrief?.preferredSourceTypes, "官方与一手来源")}`,
    ""
  ];
}

function formatQuestions(values = []) {
  return Array.isArray(values) && values.length ? values.join("；") : "无";
}

function formatList(values = [], fallback = "") {
  return Array.isArray(values) && values.length ? values.join("、") : fallback;
}

function formatPriorThesisStatus(value = "") {
  return ({
    new: "新增",
    strengthened: "增强",
    weakened: "减弱",
    continued: "延续",
    falsified: "证伪",
    initial_baseline: "首次建立基线"
  })[value] || "待对照";
}

module.exports = { formatInvestmentThemesForPrompt };
