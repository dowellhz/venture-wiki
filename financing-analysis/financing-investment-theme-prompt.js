"use strict";

const {
  CORE_SECTIONS,
  DYNAMIC_LENSES,
  EVIDENCE_LEVELS,
  FRAMEWORK_ID,
  getFinancingAnalysisCadence,
  getFinancingAnalysisDomainFramework
} = require("./financing-investment-analysis-framework.js");

function buildFinancingInvestmentThemePrompt({
  events = [],
  reportKind = "weekly",
  variant = "compare",
  from = "",
  to = "",
  hasHistoricalBaseline = false,
  historicalBaseline = null
} = {}) {
  const cadence = getFinancingAnalysisCadence(reportKind);
  const domainFramework = getFinancingAnalysisDomainFramework(variant);
  return [
    "你是面向专业投资人的 VC 融资分析规划器。只输出合法 JSON，不撰写最终报告。",
    `使用固定框架 ${FRAMEWORK_ID}。你只能选择分析视角和组织论证，不能发明新的报告方法论。`,
    "核心问题是：本期融资共同反映什么、资金为何流向这些方向、产业价值向哪里迁移、哪些是新方向、哪些只是样本噪声。",
    "输入事件是融资事实唯一白名单。不得新增、替换、重新分类或修改公司、金额、轮次、投资方和地区。",
    "公司只能作为论点证据，不得把公司简介拼接成行业分析。",
    "事实、样本内共性、历史趋势和外部行业研究必须分层；单期共性不得直接写成长期趋势。",
    hasHistoricalBaseline
      ? `输入包含${cadence.baselineWindow}历史基线；只有存在明确比较结果时才允许 evidenceLevel=historical。`
      : `输入没有${cadence.baselineWindow}历史基线；所有趋势结论最多为 sample，必须明确只是本期样本。`,
    "历史增长桶只能支持事件数、披露率和披露金额的跨期变化；不能单独证明某个细分主题升温。上一期主题只能作为判断对照，不能计入本期融资样本。",
    "如果上一期主题可用，明确识别本期论点是延续、增强、减弱、证伪还是新增；只有本期事件或外部研究提供的新证据才能改变置信度。",
    "禁止使用“大模型进步”“降本增效”“市场空间广阔”“资本持续看好”等无具体证据套话。",
    "禁止生成下周跟踪清单、投资经理任务和逐家公司重复的核验清单。",
    `先生成 5—${cadence.maxInsightCandidates} 个彼此独立的 insight 候选，供后续深度研究验证；不要在规划阶段只保留最稳妥、最没有争议的观点。`,
    `系统会依据洞察质量从候选中选择最多 ${cadence.maxThemes} 个主题，并使用最多 ${cadence.maxLenses} 个动态视角。候选不足 5 个时可以少于 5 个，但不得用套话凑数。`,
    "每个候选必须包含跨事件观察、解释、因果链、商业机制、价值捕获位置、投资决策含义、反向证据、证伪条件和置信度。",
    "候选属于 claimScope=analysis 的分析假设，不是确定融资事实。大胆、反共识或尚未证实的判断可以保留，但必须写清事实底座、推理链和什么情况会推翻它。",
    "对每个候选按新颖性、推理完整度、投资相关性、跨事件综合和可证伪性分别给 0—5 分。评分只用于排序和增强，不得把低分候选伪装成硬事实。",
    "单个高影响事件只能作为 notable_signal，不能单独证明行业趋势。",
    "数据不足时降低结论强度或不生成主题，不得为了填满栏目制造结论。",
    "",
    "固定核心章节：",
    JSON.stringify(CORE_SECTIONS),
    "允许选择的动态视角：",
    JSON.stringify(DYNAMIC_LENSES),
    "允许使用的证据等级：",
    JSON.stringify(EVIDENCE_LEVELS),
    ...(domainFramework ? [
      "领域分析结构：",
      JSON.stringify(domainFramework),
      "主题规划必须使用上述领域结构组织样本共性和因果链，不得只按公司或宽泛行业标签罗列融资事件。"
    ] : []),
    "",
    "输出 JSON 结构：",
    JSON.stringify({
      sampleAssessment: {
        dataLimitations: [],
        distortions: [],
        allowedConclusionStrength: "low|medium|high"
      },
      capitalStructure: {
        stagePattern: "",
        amountPattern: "",
        geographyPattern: "",
        investorPattern: "",
        historicalChanges: [],
        interpretation: ""
      },
      selectedLenses: [{ id: "technology_value_chain", reason: "", requiredEvidence: [] }],
      insightCandidates: [{
        id: "theme_1",
        name: "",
        claimScope: "analysis",
        signalType: "commonality|notable_signal",
        evidenceLevel: "sample|historical|researched",
        maturity: "candidate_new_direction|existing_direction_shift|established|uncertain",
        confidence: 0,
        eventIds: ["event_id"],
        commonalityDimensions: ["technology|product|customer|business_model|commercialization|financing_stage|capital_behavior|value_chain|geography|regulation|supply_chain"],
        observation: "从结构化事件直接观察到的样本共性",
        interpretation: "对共性的分析解释，不冒充事实",
        sharedPattern: "",
        oneSentenceThesis: "",
        historicalComparison: "",
        priorThesisStatus: "new|strengthened|weakened|continued|falsified|initial_baseline",
        priorThemeName: "上一期对应主题；没有则为空",
        confidenceChange: "置信度为何相对上一期变化；首次建立基线时说明无历史判断",
        causalChain: ["外部条件变化", "客户或产业行为变化", "资本行为变化", "价值链影响"],
        commercialMechanism: "",
        valueCapture: "价值可能沉淀的位置与原因",
        winnerArchetype: "",
        potentialMoats: [],
        investorImplication: "",
        counterEvidence: [],
        invalidationConditions: ["什么可观察事实会推翻该判断"],
        qualityAssessment: {
          novelty: 0,
          reasoningCompleteness: 0,
          investmentRelevance: 0,
          crossEventSynthesis: 0,
          falsifiability: 0
        },
        industryResearchQuestions: [],
        researchBrief: {
          definitionQuestions: [],
          demandQuestions: [],
          valueChainQuestions: [],
          commercializationQuestions: [],
          competitionQuestions: [],
          preferredSourceTypes: []
        }
      }],
      warnings: []
    }),
    "",
    "报告上下文：",
    JSON.stringify({
      frameworkId: FRAMEWORK_ID,
      reportKind: cadence.reportKind,
      cadence,
      variant,
      from,
      to,
      hasHistoricalBaseline,
      sampleSummary: buildSampleSummary(events, { variant }),
      historicalBaseline: hasHistoricalBaseline ? historicalBaseline : null
    }),
    "",
    "结构化融资事件：",
    JSON.stringify(events.map(projectEventForThemeAnalysis))
  ].join("\n");
}

function buildSampleSummary(events = [], options = {}) {
  const values = Array.isArray(events) ? events.filter(Boolean) : [];
  const variant = String(options.variant || values.find((event) => event?.topicClassification?.topic)?.topicClassification?.topic || "").trim().toLowerCase();
  const counts = (field) => values.reduce((result, event) => {
    const value = cleanText(field(event), 100) || "unknown";
    result[value] = (result[value] || 0) + 1;
    return result;
  }, {});
  const summary = {
    eventCount: values.length,
    disclosedAmountCount: values.filter((event) => isDisclosed(event.financingAmount)).length,
    regionCounts: counts((event) => event.region),
    roundCounts: counts((event) => event.financingRound),
    investorDisclosedCount: values.filter((event) => normalizeList(event.investors, 1, 120).length).length
  };
  if (variant === "ai" || (!variant && values.some((event) => event?.topicClassification?.layer))) {
    summary.layerCounts = counts((event) => event.topicClassification?.layer);
  }
  if (variant === "healthcare") summary.subSectorCounts = counts((event) => event.topicClassification?.subSector);
  return summary;
}

function projectEventForThemeAnalysis(event = {}) {
  return {
    eventId: cleanText(event.id || event.radarCandidateId || event.entryId, 240),
    companyName: cleanText(event.companyName || event.displayName, 200),
    region: cleanText(event.region, 30),
    industry: cleanText(event.industry, 160),
    financingDate: cleanText(event.financingDate, 40),
    financingRound: cleanText(event.financingRound, 100),
    financingAmount: cleanText(event.financingAmount, 120),
    investors: normalizeList(event.investors, 8, 120),
    business: cleanText(event.business, 600),
    summary: cleanText(event.summary, 600),
    whyItMatters: cleanText(event.whyItMatters, 500),
    topicClassification: projectTopicClassification(event.topicClassification)
  };
}

function projectTopicClassification(value = {}) {
  return {
    topic: cleanText(value?.topic, 40),
    layer: cleanText(value?.layer, 80),
    subSector: cleanText(value?.subSector, 160),
    primaryVertical: cleanText(value?.primaryVertical, 160),
    confidence: Number(value?.confidence || 0)
  };
}

function isDisclosed(value = "") {
  const text = cleanText(value, 120);
  return Boolean(text) && !/未披露|undisclosed|unknown|待核验/i.test(text);
}

function normalizeList(value, limit, maxLength) {
  const values = Array.isArray(value) ? value : String(value || "").split(/[、,，;；]/u);
  return values.map((item) => cleanText(item, maxLength)).filter(Boolean).slice(0, limit);
}

function cleanText(value, maxLength) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

module.exports = {
  buildFinancingInvestmentThemePrompt,
  buildSampleSummary,
  projectEventForThemeAnalysis
};
