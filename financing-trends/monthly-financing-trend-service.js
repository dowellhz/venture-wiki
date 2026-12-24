"use strict";

const { normalizeDateWindow } = require("../weekly-financing/weekly-financing-data-service.js");
const {
  isHealthcareFinancingEvent,
  resolveHealthcareCategoryLabel
} = require("../financing-analysis/public.js");
const {
  buildChinaFinancingTrendDigest,
  buildChinaFinancingTrendPrompt,
  inspectChinaFinancingTrendReport,
  normalizeChinaFinancingTrendReportHeadings
} = require("./china-financing-trend-service.js");
const {
  formatAmountBandStats,
  formatCapitalConcentration,
  formatCnyAmount,
  formatCompactEventList,
  formatEventList,
  formatIndustryRoundMatrix,
  formatIndustryStats,
  formatInvestorStats,
  formatRegionStats,
  formatRoundStats
} = require("./china-financing-trend-formatters.js");
const { buildFinancingTrendStatistics, normalizeRegion } = require("./financing-trend-statistics.js");
const { buildFinancingGrowthSeries } = require("./financing-growth-series.js");
const {
  formatInvestmentThemesForPrompt,
  getFinancingAnalysisDomainFramework,
  resolveAiFinancingLayerLabel,
  formatIndustryResearchPromptContext,
  inspectFinalReportArtifact
} = require("../financing-analysis/public.js");
const {
  formatMonthlyFinancingCompanyContext
} = require("./monthly-financing-company-context-formatter.js");
const {
  buildMonthlyFinancingTrendTitle,
  getMonthlyFinancingTrendVariant,
  normalizeMonthlyFinancingTrendVariant
} = require("./monthly-financing-trend-variant-registry.js");
const {
  placeKnownBiasesUnderRisks
} = require("./monthly-financing-report-structure-normalizer.js");

function buildMonthlyFinancingTrendDigest(events = [], options = {}) {
  const variant = normalizeMonthlyFinancingTrendVariant(options.variant);
  if (variant === "cn") {
    const growthEvents = (Array.isArray(options.growthEvents) ? options.growthEvents : events)
      .filter((event) => event?.region === "CN");
    return {
      ...buildChinaFinancingTrendDigest(events, options),
      variant,
      financingGrowth: buildMonthlyGrowthSeries(growthEvents, options)
    };
  }
  const config = getMonthlyFinancingTrendVariant(variant);
  const window = normalizeDateWindow(options);
  const selectedEvents = (Array.isArray(events) ? events : []).filter((event) => includeEvent(event, variant));
  const growthEvents = (Array.isArray(options.growthEvents) ? options.growthEvents : selectedEvents)
    .filter((event) => includeEvent(event, variant));
  const statisticsOptions = {
    ...options,
    ...(variant === "healthcare" ? { industryResolver: resolveHealthcareCategoryLabel } : {}),
    ...(variant === "ai" ? { industryResolver: resolveAiFinancingLayerLabel } : {})
  };
  const digest = {
    id: `${config.idPrefix}_${window.fromDate}_${window.toDate}`,
    from: window.fromDate,
    to: window.toDate,
    title: buildMonthlyFinancingTrendTitle(variant, { from: window.fromDate, to: window.toDate }),
    variant,
    region: variant === "overseas" ? "OVERSEAS" : "ALL",
    ...buildFinancingTrendStatistics(selectedEvents, statisticsOptions),
    financingGrowth: buildMonthlyGrowthSeries(growthEvents, options),
    generatedAt: (options.now instanceof Date ? options.now : new Date()).toISOString()
  };
  digest.summaryBullets = buildSummaryBullets(digest);
  return digest;
}

function buildMonthlyGrowthSeries(events, options) {
  const growth = buildFinancingGrowthSeries(events, {
    period: "monthly",
    to: options.to || options.toDate
  });
  const warning = String(options.growthUnavailableWarning || "").trim();
  if (!warning) return growth;
  return {
    ...growth,
    unavailable: true,
    charts: [],
    warnings: [warning, ...(growth.warnings || [])]
  };
}

function buildMonthlyFinancingTrendPrompt(digest = {}, options = {}) {
  const variant = normalizeMonthlyFinancingTrendVariant(options.variant || digest.variant);
  if (variant === "cn") return buildChinaFinancingTrendPrompt(digest);
  const config = getMonthlyFinancingTrendVariant(variant);
  const domainFramework = getFinancingAnalysisDomainFramework(variant);
  return [
    `请基于以下系统结构化样本，生成中文 Markdown ${config.entryTitle}研究报告。`,
    "",
    "重要限制：",
    "- 只能使用输入中的融资事件做样本统计，不要从零新增融资事件。",
    "- 可以补充行业、监管、支付、技术和资本市场背景，但所有新增事实必须附公开来源 URL。",
    "- 必须明确说明这是系统库内样本，不等同于全市场完整统计。",
    "- ‘样本口径与偏差’只保留样本来源、覆盖范围和统计定义；详细的‘已知偏差’放在靠后的‘风险与待核验信息’下，且同一偏差不要重复书写。",
    "- 未披露金额不能按 0 计入规模；涉及金额比较时必须同时报告样本数和金额披露率。",
    "- 必须同时分析金额分层、资本集中度、轮次、行业与轮次交叉、活跃投资机构、头部公司和早期公司。",
    "- 必须遵循系统给出的固定投资分析框架：验证跨事件融资共性，再解释资本结构、因果链、商业机制、价值链迁移、赢家形态和反向证据。",
    "- 对每个候选方向给出「确认」「待观察」或「不支持」；没有历史基线或外部证据时不得声称新趋势已经形成。",
    "- 不得生成未来跟踪清单、投资经理任务或逐家公司重复的待验证事项；“投资含义与反向证据”只讨论论点、适用边界和推翻条件。",
    "- 机构涉及金额只是其参与交易金额之和，不代表该机构实际出资额。",
    ...(variant === "healthcare" ? [
      "- 必须分别分析中国与海外医疗融资，再比较细分赛道、监管、临床验证、支付和商业化路径。",
      `- 必须按${domainFramework.primaryStructure}组织领域结构，并解释资本在研发、临床、注册、生产、准入、支付与商业化链条中的位置和迁移。`,
      "- 药物与治疗需要区分技术平台和单一资产、临床阶段与授权交易；器械与诊断需要分析临床价值、注册、采购和耗材模式；医疗服务与数字医疗需要分析支付方、获客留存和可复制交付。",
      "- 不得把不同验证路径的医疗公司混成笼统的“医疗创新”主题；公司只能作为融资共性和产业机制的证据。",
      "- 不要把单家公司融资金额外推为医疗行业市场规模。"
    ] : variant === "ai" ? [
      "- 必须分别分析中国与海外 AI 融资，并比较模型、基础设施、Agent、应用层和具身智能的融资结构。",
      "- 输入事件已经通过系统结构化分类或 AI 主营业务判断；不得把其他公司补充为融资样本。",
      "- 必须区分 AI 原生主营公司与仅在内部使用或宣传 AI 的公司，不得靠公司名或单个关键词扩充样本。",
      "- 在来源支持下分析技术路线、产品交付、客户与收入、算力与推理成本、监管以及商业化进展。",
      "- 不要把单家公司融资金额外推为 AI 行业市场规模。"
    ] : [
      "- 这是海外公司月报，只分析系统归属为海外的公司，不得生成中国公司融资榜单。",
      "- 对不同国家和地区的结论必须有样本支持，不得把海外样本等同于美国全市场。"
    ]),
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...config.requiredHeadings.map((heading) => `# ${heading}`),
    "",
    `日期范围：${digest.from || ""} 至 ${digest.to || ""}`,
    `样本数：${digest.eventCount || 0}`,
    `披露或可估算金额样本数：${digest.disclosedAmountCount || 0}`,
    `披露或可估算金额合计：${formatCnyAmount(digest.totalDisclosedAmountCny)}`,
    "",
    digest.industryResearch
      ? formatIndustryResearchPromptContext(digest.industryResearch)
      : "行业研究结构化快照不可用；不得据此编造历史变化、精确金额或需求侧结论。",
    "",
    "## 系统投资分析计划",
    formatInvestmentThemesForPrompt(digest.investmentThemes) || "投资主题分析暂不可用；不得据此编造趋势。",
    "",
    "## 系统入库公司研究上下文（仅供分析，不作为正文标签）",
    formatMonthlyFinancingCompanyContext(digest.companyResearchContext) || "本期没有可关联的入库公司档案；公司层面分析只能作为外部补充研究。",
    "",
    "## 地区结构",
    formatRegionStats(digest.regionStats),
    "",
    "## 行业分布 Top 20",
    formatIndustryStats(digest.industryStats),
    "",
    "## 轮次结构",
    formatRoundStats(digest.roundStats),
    "",
    "## 金额区间",
    formatAmountBandStats(digest.amountBandStats),
    "",
    "## 资本集中度",
    formatCapitalConcentration(digest.capitalConcentration),
    "",
    "## 活跃投资机构 Top 30",
    formatInvestorStats(digest.investorStats),
    "",
    "## 行业与轮次交叉",
    formatIndustryRoundMatrix(digest.industryRoundMatrix),
    "",
    "## 大额融资样本 Top 30",
    formatEventList(digest.topAmountEvents),
    "",
    "## 早期融资样本 Top 30",
    formatEventList(digest.earlyStageEvents),
    "",
    "## 最近代表性样本",
    formatEventList(digest.recentEvents),
    "",
    "## 完整结构化样本",
    formatCompactEventList(digest.allEvents)
  ].join("\n");
}

function inspectMonthlyFinancingTrendReport(report = "", options = {}) {
  const variant = normalizeMonthlyFinancingTrendVariant(options.variant);
  if (variant === "cn") return inspectChinaFinancingTrendReport(report, options);
  const text = normalizeMonthlyFinancingTrendReportHeadings(report, { variant });
  const config = getMonthlyFinancingTrendVariant(variant);
  const required = config.requiredHeadings || [];
  const currentMissing = findMissingHeadings(text, required);
  const legacyMissing = findMissingHeadings(text, config.legacyRequiredHeadings || []);
  const missing = legacyMissing.length === 0 ? [] : currentMissing;
  const forbidden = ["未来一个月观察"].filter((heading) => new RegExp(`^#\\s*${escapeRegExp(heading)}\\s*$`, "m").test(text));
  const hasUrl = /https?:\/\//i.test(text);
  const companyContextUsage = inspectCompanyContextUsage(text, options.companyResearchContext);
  const finalArtifact = inspectFinalReportArtifact(text, options.generation);
  return {
    ok: missing.length === 0 && forbidden.length === 0 && hasUrl && finalArtifact.ok,
    missingHeadings: missing,
    forbiddenHeadings: forbidden,
    hasUrl,
    artifactFindings: finalArtifact.blockingFindings,
    companyContextUsage,
    reason: !finalArtifact.ok
      ? finalArtifact.reason
      : missing.length
      ? `缺少章节：${missing.join("、")}`
      : forbidden.length ? `包含不应出现的章节：${forbidden.join("、")}` : hasUrl ? "" : "缺少参考来源 URL"
  };
}

function inspectCompanyContextUsage(report, context = {}) {
  const companies = Array.isArray(context?.companies) ? context.companies : [];
  const names = companies.map((company) => String(company?.companyName || "").trim()).filter(Boolean);
  const mentionedNames = names.filter((name) => String(report || "").includes(name));
  const minimumMentionedCount = Math.min(3, names.length);
  return {
    availableCompanyCount: names.length,
    mentionedCompanyCount: mentionedNames.length,
    mentionedNames,
    minimumMentionedCount,
    meetsMinimum: mentionedNames.length >= minimumMentionedCount
  };
}

function normalizeMonthlyFinancingTrendReportHeadings(report = "", options = {}) {
  const variant = normalizeMonthlyFinancingTrendVariant(options.variant);
  if (variant === "cn") return placeKnownBiasesUnderRisks(normalizeChinaFinancingTrendReportHeadings(report));
  let text = String(report || "").trim();
  if (!text) return "";
  const config = getMonthlyFinancingTrendVariant(variant);
  const requiredHeadings = [
    ...(config.requiredHeadings || []),
    ...(config.legacyRequiredHeadings || [])
  ];
  const canonicalHeadings = new Map(requiredHeadings.map((heading) => [compactHeadingKey(heading), heading]));
  const normalized = text.split("\n").map((line) => {
    const match = line.match(/^(#{1,6})\s*#?\s*(.*?)\s*$/u);
    if (!match) return line;
    const heading = stripInternalCompanyContextLabel(match[2]);
    const canonical = canonicalHeadings.get(compactHeadingKey(heading));
    if (canonical) return `# ${canonical}`;
    return heading && heading !== match[2] ? `${match[1]} ${heading}` : line;
  }).join("\n");
  return placeKnownBiasesUnderRisks(normalized);
}

function compactHeadingKey(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/gu, "");
}

function findMissingHeadings(report = "", headings = []) {
  return headings.filter((heading) => !new RegExp(`^#\\s*${escapeRegExp(heading)}\\s*$`, "m").test(report));
}

function stripInternalCompanyContextLabel(value = "") {
  return String(value || "")
    .replace(/\s*(?:——|—|--|-)?\s*(?:（\s*)?资料包公司(?:\s*）)?\s*$/u, "")
    .trim();
}

function includeEvent(event = {}, variant = "cn") {
  if (!event || typeof event !== "object") return false;
  if (variant === "overseas") return normalizeRegion(event.region) === "OVERSEAS";
  if (variant === "healthcare") return ["CN", "OVERSEAS"].includes(normalizeRegion(event.region)) && isHealthcareFinancingEvent(event);
  if (variant === "ai") {
    return ["CN", "OVERSEAS"].includes(normalizeRegion(event.region))
      && event.topicClassification?.topic === "ai"
      && event.topicClassification?.included === true;
  }
  return normalizeRegion(event.region) === "CN";
}

function buildSummaryBullets(digest = {}) {
  const topIndustries = (digest.industryStats || []).slice(0, 5).map((item) => item.industry).join("、") || "未分类";
  const topInvestors = (digest.investorStats || []).slice(0, 5).map((item) => item.investor).join("、") || "暂无可核验机构";
  const concentration = formatPercent(digest.capitalConcentration?.top5Share);
  if (digest.variant === "healthcare") {
    const cnCount = digest.regionStats?.find((item) => item.region === "CN")?.count || 0;
    const overseasCount = digest.regionStats?.find((item) => item.region === "OVERSEAS")?.count || 0;
    return [
      `系统样本覆盖 ${digest.eventCount || 0} 起医疗健康融资事件，其中中国 ${cnCount} 起、海外 ${overseasCount} 起。`,
      `披露或可估算金额 ${digest.disclosedAmountCount || 0} 起，合计 ${formatCnyAmount(digest.totalDisclosedAmountCny)}，Top 5 占 ${concentration}。`,
      `高频医疗细分方向包括 ${topIndustries}；活跃投资机构包括 ${topInvestors}。`,
      "该报告为系统库样本趋势分析，不等同于全市场完整医疗投融资统计。"
    ];
  }
  if (digest.variant === "ai") {
    const cnCount = digest.regionStats?.find((item) => item.region === "CN")?.count || 0;
    const overseasCount = digest.regionStats?.find((item) => item.region === "OVERSEAS")?.count || 0;
    return [
      `系统样本覆盖 ${digest.eventCount || 0} 起 AI 公司融资事件，其中中国 ${cnCount} 起、海外 ${overseasCount} 起。`,
      `披露或可估算金额 ${digest.disclosedAmountCount || 0} 起，合计 ${formatCnyAmount(digest.totalDisclosedAmountCny)}，Top 5 占 ${concentration}。`,
      `高频 AI 技术层包括 ${topIndustries}；活跃投资机构包括 ${topInvestors}。`,
      "该报告为系统库内经主营业务分类的 AI 样本趋势分析，不等同于全球完整 AI 投融资统计。"
    ];
  }
  return [
    `系统样本覆盖 ${digest.eventCount || 0} 起海外融资事件，其中 ${digest.disclosedAmountCount || 0} 起披露或可估算金额。`,
    `披露或可估算金额合计 ${formatCnyAmount(digest.totalDisclosedAmountCny)}，Top 5 占 ${concentration}。`,
    `高频行业包括 ${topIndustries}；活跃投资机构包括 ${topInvestors}。`,
    "该报告为系统库内海外样本趋势分析，不等同于美国或全球完整投融资统计。"
  ];
}

function formatPercent(value = 0) {
  const ratio = Number(value);
  if (!Number.isFinite(ratio)) return "0%";
  return `${(ratio * 100).toFixed(1).replace(/\.0$/u, "")}%`;
}

function escapeRegExp(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  buildMonthlyFinancingTrendDigest,
  buildMonthlyFinancingTrendPrompt,
  inspectMonthlyFinancingTrendReport,
  normalizeMonthlyFinancingTrendReportHeadings
};
