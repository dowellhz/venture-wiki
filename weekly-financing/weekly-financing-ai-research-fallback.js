"use strict";
const { escapeTableCell } = require("../shared/markdown-table-cell.js");

const {
  isEarlyStageRound,
  selectTopAmountEvents
} = require("./weekly-financing-digest-selection.js");
const { parseFinancingAmountCny } = require("./currency-parser.js");
const { normalizeCompactCompanyName } = require("../shared/company-name-normalizer.js");
const { getIndustryResearchProfile } = require("../financing-analysis/public.js");
const { renderMarketThermometer } = require("./weekly-financing-market-thermometer.js");

const LAYER_LABELS = Object.freeze({
  model: "模型层",
  infrastructure: "基础设施层",
  agent: "Agent 层",
  application: "应用层",
  embodied: "具身智能层"
});

function buildAiWeeklyResearchFallback(digest = {}, warning = "") {
  const profile = getIndustryResearchProfile({ cadence: "weekly", variant: "ai" });
  const cnEvents = Array.isArray(digest.cnEvents) ? digest.cnEvents : [];
  const overseasEvents = Array.isArray(digest.overseasEvents) ? digest.overseasEvents : [];
  const allEvents = [...cnEvents, ...overseasEvents];
  const focusEvents = selectInvestmentManagerFocusEvents(digest, allEvents);
  const sourceUrls = Array.from(new Set(allEvents.flatMap((event) => event.sourceUrls || []).filter(isPublicUrl)));
  const report = [
    "# 本周核心行业判断",
    "",
    ...renderExecutiveTakeaways(allEvents, cnEvents, overseasEvents, focusEvents, digest.investmentThemes),
    "",
    "# 行业边界与样本质量",
    "",
    ...renderMarketThermometer(allEvents, cnEvents, overseasEvents, digest.financingGrowth),
    `- **内容降级说明：** ${warning || "深度研究服务未提供可安全发布的完整分析，本报告基于结构化事件生成投资人保底版。"}`,
    ...renderDataWarnings(allEvents, digest.entityIsolation),
    "",
    "# 行业阶段与关键变量",
    "",
    ...renderThesisTracker(digest.investmentThemes, digest.priorWeekContext),
    "",
    "# 价值链与资本流向",
    "",
    ...renderTechnologySignals(allEvents, digest.investmentThemes),
    "",
    "# 需求侧与商业化证据",
    "",
    ...renderRegionComparison(cnEvents, overseasEvents),
    "",
    "# 战略群组与公司证据",
    "",
    ...renderFocusCompanies(focusEvents, digest.investmentThemes),
    "",
    "# 行业机会地图",
    "",
    ...renderOpportunityMap(focusEvents, digest.investmentThemes),
    "",
    "# 反向证据与证伪指标",
    "",
    ...renderNextWeekIndicators(digest.investmentThemes),
    "",
    "# 事件与来源附录",
    "",
    "## 全量事件附录",
    "",
    ...renderEventAppendix(allEvents),
    "",
    "## 来源索引",
    "",
    ...(sourceUrls.length
      ? sourceUrls.map((url, index) => `- [${index + 1}] ${url}`)
      : ["- 本周事件池未保留可公开访问的来源 URL，相关事实需继续核验。"])
  ].join("\n").trim();
  return {
    report,
    sources: sourceUrls.map((url) => ({ url })),
    quality: {
      ok: true,
      fallback: true,
      audience: "investor",
      warning: warning || "使用结构化事件生成投资人保底报告",
      requiredHeadings: profile.headings
    }
  };
}

function renderOpportunityMap(events = [], analysis = {}) {
  const themes = Array.isArray(analysis?.themes) ? analysis.themes : [];
  if (!themes.length) return ["当前证据不足以形成行业机会优先级，保留事件作为下一期基线。"];
  return themes.slice(0, 4).map((theme) => (
    `- **${theme.name}：** ${theme.investorImplication || "保持观察"}；证据公司：${(theme.companyNames || []).join("、") || companyNames(events, 3)}。`
  ));
}

function renderExecutiveTakeaways(allEvents, cnEvents, overseasEvents, focusEvents, analysis = {}) {
  if (!allEvents.length) return ["- **结论：** 本周暂无高置信度 AI 主营公司融资事件，不形成投资方向判断。"];
  const layers = summarizeLayers(allEvents);
  const leadingLayer = layers[0];
  const topDeal = focusEvents[0];
  const earlyCount = allEvents.filter((event) => isEarlyStageRound(event.financingRound)).length;
  const leadingTheme = analysis?.themes?.[0];
  return [
    `- **事件边界：** 本周确认 ${allEvents.length} 起 AI 主营公司融资事件，中国 ${cnEvents.length} 起、海外 ${overseasEvents.length} 起；以下判断仅代表当前事件池，不外推为市场份额。`,
    leadingLayer
      ? `- **产品层信号：** ${layerLabel(leadingLayer.layer)}事件最多（${leadingLayer.events.length} 起），代表项目包括 ${companyNames(leadingLayer.events, 3)}；数量领先不等同于融资金额或商业成熟度领先。`
      : "- **产品层信号：** 当前事件缺少可用的 AI 层级分类。",
    topDeal
      ? `- **优先阅读：** ${companyName(topDeal)}披露${compactFacts(topDeal)}，应优先核验其产品壁垒、客户采用和融资条款。`
      : "- **优先阅读：** 当前没有足够信息形成重点项目排序。",
    `- **阶段信号：** ${earlyCount} 起属于种子、天使或 A 轮等早期阶段；融资本身不能替代产品可用性、付费验证和交付成本证据。`,
    `- **论点证据：** 正文选择 ${companyNames(focusEvents, 5)} 作为代表样本，其余 ${Math.max(0, allEvents.length - focusEvents.length)} 起事件保留在附录，避免把公司列表当成分析。`,
    leadingTheme
      ? `- **资本趋势假设：** ${leadingTheme.trendInterpretation}；证据公司为 ${leadingTheme.companyNames.join("、")}。当前仅为${maturityLabel(leadingTheme.maturity)}，仍需行业研究验证。`
      : "- **资本趋势边界：** 投资主题分析暂不可用，本期不从固定分类数量直接推出新方向。"
  ];
}

function renderThesisTracker(analysis = {}, prior = {}) {
  const themes = Array.isArray(analysis?.themes) ? analysis.themes : [];
  if (!themes.length) return ["本期没有满足跨事件证据要求的投资主题，判断跟踪器保持空白。"];
  const priorThemes = Array.isArray(prior?.themes) ? prior.themes : [];
  return [
    "| 当前判断 | 状态 | 置信度 | 本周证据 |",
    "|---|---|---:|---|",
    ...themes.map((theme) => {
      const previous = priorThemes.find((item) => cleanText(item.name) === cleanText(theme.name));
      const status = thesisStatusLabel(theme.priorThesisStatus)
        || (prior?.available ? (previous ? "延续" : "新增") : "新增 / 首次建立基线");
      return `| ${escapeTable(theme.oneSentenceThesis || theme.trendInterpretation || theme.name)} | ${status} | ${formatConfidence(theme.confidence)} | ${escapeTable((theme.companyNames || []).join("、") || "结构化样本不足")} |`;
    }),
    "",
    prior?.available
      ? `**对照范围：** 上一期为 ${prior.from || ""} 至 ${prior.to || ""}；保底报告仅做同名主题对照，不执行语义合并。`
      : "**对照范围：** 没有可用的上一期同类周报，本期只建立初始判断基线。"
  ];
}

function renderTechnologySignals(events, analysis = {}) {
  const themes = Array.isArray(analysis?.themes) ? analysis.themes : [];
  if (themes.length) return themes.flatMap((theme) => [
    `## ${theme.name}`,
    "",
    `- **融资共性：** ${theme.sharedPattern}`,
    `- **核心论点：** ${theme.oneSentenceThesis || theme.trendInterpretation}`,
    `- **因果链：** ${(theme.causalChain || theme.whyNowHypotheses || []).join("；") || "待行业研究"}`,
    `- **商业机制：** ${theme.commercialMechanism || "待行业研究"}`,
    `- **赢家形态：** ${theme.winnerArchetype || "待行业研究"}`,
    `- **暂定投资含义：** ${theme.investorImplication}`,
    `- **反向证据：** ${(theme.counterEvidence || theme.counterSignals || []).join("；")}`,
    `- **行业研究问题：** ${(theme.industryResearchQuestions || themeResearchQuestions(theme)).join("；") || "待补充"}`,
    `- **研究状态：** ${maturityLabel(theme.maturity)}，深度研究服务不可用时不得升级为确定性趋势。`,
    ""
  ]);
  const groups = summarizeLayers(events).slice(0, 4);
  if (!groups.length) return ["- 当前事件未保留足够的产品或技术路线证据。"];
  return [
    "## 可验证的正向信号",
    "",
    ...groups.map(({ layer, events: layerEvents }) => (
      `- **${layerLabel(layer)}：** ${companyNames(layerEvents, 3)}构成本周代表样本；当前只能确认分类分布，尚未形成跨事件共性研究结论。`
    )),
    "",
    "## 反向信号与证据边界",
    "",
    "- 融资金额不能替代收入质量、客户留存、交付毛利或技术壁垒验证。",
    "- 同一产品层事件较多，只能说明本周样本集中，不能推导行业资金持续流入。",
    "- 当前结构化事件没有统一的收入、毛利、估值和客户留存字段，相关判断必须进入后续尽调。"
  ];
}

function renderRegionComparison(cnEvents, overseasEvents) {
  if (!cnEvents.length && !overseasEvents.length) return ["本周暂无可比较事件。"];
  return [
    "| 维度 | 中国 | 海外 | 可得结论 |",
    "|---|---|---|---|",
    `| 事件数量 | ${cnEvents.length} | ${overseasEvents.length} | 只反映当前入选样本，不代表市场规模 |`,
    `| 早期融资 | ${countEarly(cnEvents)} | ${countEarly(overseasEvents)} | 用于观察新项目供给，不能替代质量判断 |`,
    `| 代表产品层 | ${escapeTable(topLayerLabel(cnEvents))} | ${escapeTable(topLayerLabel(overseasEvents))} | 需要结合金额与项目成熟度复核 |`,
    `| 优先项目 | ${escapeTable(companyNames(cnEvents, 3))} | ${escapeTable(companyNames(overseasEvents, 3))} | 按本周结构化融资信息初筛 |`,
    "",
    "**商业化比较：** 当前事件缺少统一口径的收入、续费、毛利和客户集中度数据，不对国内外商业化成熟度作强行排名。"
  ];
}

function renderFocusCompanies(events, analysis = {}) {
  if (!events.length) return ["本周暂无可形成投资观察的重点公司。"];
  return [
    "| 公司 | 当前判断 | 为什么现在看 | 最大证据缺口 | 动作 |",
    "|---|---|---|---|---|",
    ...events.map((event) => `| ${escapeTable(companyName(event))} | ${escapeTable(companyThemeJudgment(event, analysis))} | ${escapeTable(`${compactFacts(event)}；${companyEvidenceRole(event, analysis)}`)} | ${escapeTable(eventRisk(event))} | ${companyRadarAction(event, analysis)} |`)
  ];
}

function renderNextWeekIndicators(analysis = {}) {
  const themes = Array.isArray(analysis?.themes) ? analysis.themes : [];
  if (!themes.length) return ["- 若下期仍没有满足跨事件证据要求的主题，则维持“不形成方向判断”。"];
  return themes.flatMap((theme) => {
    const indicators = Array.isArray(theme.invalidationConditions) && theme.invalidationConditions.length
      ? theme.invalidationConditions
      : (theme.counterEvidence || theme.counterSignals || []);
    return (indicators.length ? indicators : ["后续事件没有提供新的客户、商业化或资本协同证据"])
      .slice(0, 2)
      .map((indicator) => `- **${theme.name}｜削弱或证伪：** ${indicator}`);
  });
}

function companyRadarAction(event, analysis = {}) {
  const theme = findCompanyTheme(event, analysis);
  if (theme && parseFinancingAmountCny(event.financingAmount) > 0 && eventNarrative(event)) return "深入研究";
  if (theme) return "持续跟踪";
  return isEarlyStageRound(event.financingRound) ? "技术观察" : "暂不关注";
}

function companyEvidenceRole(event, analysis = {}) {
  const theme = findCompanyTheme(event, analysis);
  return theme ? `“${theme.name}”的支持样本` : `${layerLabel(eventLayer(event))}的边界样本`;
}

function companyThemeJudgment(event, analysis = {}) {
  const theme = findCompanyTheme(event, analysis);
  if (!theme) return `当前只能进入“重点核验”，尚无跨事件主题支持；${layerConditionalThesis(eventLayer(event))}`;
  return `该公司是“${theme.name}”的证据样本；暂定含义为${theme.investorImplication}。主题仍处于${maturityLabel(theme.maturity)}。`;
}

function findCompanyTheme(event, analysis = {}) {
  const eventId = cleanText(event?.id || event?.radarCandidateId || event?.entryId);
  return (analysis?.themes || []).find((theme) => theme.eventIds?.includes(eventId));
}

function themeResearchQuestions(theme = {}) {
  const brief = theme.researchBrief || {};
  return [
    ...(brief.definitionQuestions || []),
    ...(brief.demandQuestions || []),
    ...(brief.valueChainQuestions || []),
    ...(brief.commercializationQuestions || []),
    ...(brief.competitionQuestions || [])
  ].slice(0, 6);
}

function maturityLabel(value = "") {
  const labels = {
    candidate_new_direction: "候选新方向",
    existing_direction_shift: "已有方向的结构变化",
    established: "已确认趋势",
    uncertain: "待观察"
  };
  return labels[value] || "待观察";
}

function renderDataWarnings(events, isolation = null) {
  const warnings = [];
  if (isolation?.count) warnings.push(`- **数据质量：** 已隔离 ${isolation.count} 个主体，原因和主体记录随产物保留。`);
  const noAmount = events.filter((event) => !event.financingAmount).length;
  const noRound = events.filter((event) => !event.financingRound).length;
  const noInvestors = events.filter((event) => !(event.investors || []).length).length;
  const noUrl = events.filter((event) => !(event.sourceUrls || []).some(isPublicUrl)).length;
  if (noAmount) warnings.push(`- **字段缺口：** ${noAmount} 起事件未披露融资金额。`);
  if (noRound) warnings.push(`- **字段缺口：** ${noRound} 起事件未披露融资轮次。`);
  if (noInvestors) warnings.push(`- **字段缺口：** ${noInvestors} 起事件未披露投资方。`);
  if (noUrl) warnings.push(`- **来源缺口：** ${noUrl} 起事件缺少公开来源 URL。`);
  warnings.push("- **判断边界：** 估值、收入、毛利、留存、客户集中度和退出路径若无来源，不进入确定性结论。");
  return warnings;
}

function renderEventAppendix(events) {
  if (!events.length) return ["本周暂无高置信度 AI 主营公司融资事件。"];
  return [
    "| 地区 | 公司 | 轮次 | 金额 | 产品层 | 投资方 |",
    "|---|---|---|---|---|---|",
    ...events.map((event) => [
      event.region === "CN" ? "中国" : "海外",
      companyName(event),
      event.financingRound || "未披露",
      event.financingAmount || "未披露",
      layerLabel(eventLayer(event)),
      (event.investors || []).join("、") || "未披露"
    ].map(escapeTable).join(" | ")).map((row) => `| ${row} |`)
  ];
}

function selectInvestmentManagerFocusEvents(digest, allEvents, limit = 8) {
  const amountRanked = selectTopAmountEvents(allEvents, { limit: Math.max(limit, allEvents.length) });
  const cn = amountRanked.filter((event) => event.region === "CN").slice(0, 3);
  const overseas = amountRanked.filter((event) => event.region === "OVERSEAS").slice(0, 4);
  const required = new Set([...cn, ...overseas].map(eventIdentity));
  const selected = uniqueEvents(
    amountRanked.filter((event) => required.has(eventIdentity(event)))
  ).slice(0, limit);
  const candidates = uniqueEvents([
    ...amountRanked,
    ...(digest.topAmountEvents || []),
    ...(digest.earlyStageEvents || []),
    ...(digest.keyCompanies || []),
    ...allEvents
  ]);
  for (const event of candidates) {
    if (selected.length >= limit) break;
    if (!selected.some((item) => eventIdentity(item) === eventIdentity(event))) selected.push(event);
  }
  return selected;
}

function summarizeLayers(events) {
  const groups = new Map();
  for (const event of events) {
    const layer = eventLayer(event);
    if (!groups.has(layer)) groups.set(layer, []);
    groups.get(layer).push(event);
  }
  return Array.from(groups, ([layer, layerEvents]) => ({ layer, events: layerEvents }))
    .sort((a, b) => b.events.length - a.events.length || a.layer.localeCompare(b.layer));
}

function eventNarrative(event) {
  return [event.whyItMatters, event.business, event.summary]
    .map(cleanText)
    .find((value) => value && !looksLikeMaterialPollution(value)) || "";
}

function looksLikeMaterialPollution(value) {
  return /隐私政策|privacy policy|依法须经批准|凭营业执照|自主开展经营活动|cookie policy|网站导航/i.test(value);
}

function compactFacts(event) {
  return [event.financingRound, event.financingAmount, investorSummary(event)]
    .filter(Boolean).join("、") || "融资信息尚不完整";
}

function investorSummary(event) {
  const investors = (event.investors || []).filter(Boolean);
  return investors.length ? `投资方包括 ${investors.slice(0, 4).join("、")}` : "";
}

function eventRisk(event) {
  const missing = [];
  if (!event.financingRound) missing.push("轮次");
  if (!event.financingAmount) missing.push("金额");
  if (!(event.investors || []).length) missing.push("投资方");
  if (!eventNarrative(event)) missing.push("产品与商业化描述");
  return missing.length
    ? `结构化事件仍缺少${missing.join("、")}，在补齐前不应升级为确定性投资结论。`
    : "融资事实已具备基础材料，但客户、收入、留存、毛利和竞争壁垒仍需独立验证。";
}

function layerConditionalThesis(layer) {
  const values = {
    model: "只有模型性能、推理成本与独立客户采用同时得到验证，才具备进一步投资讨论基础。",
    infrastructure: "只有兼容性、单位经济性与规模化部署得到验证，才具备进一步投资讨论基础。",
    agent: "只有任务成功率、人工接管率、续费和交付毛利得到验证，才具备进一步投资讨论基础。",
    application: "只有客户付费、留存和可复制交付得到验证，才具备进一步投资讨论基础。",
    embodied: "只有真实场景稳定性、单位成本和批量交付得到验证，才具备进一步投资讨论基础。"
  };
  return values[layer] || "只有产品、客户和单位经济性得到验证，才具备进一步投资讨论基础。";
}

function topLayerLabel(events) {
  const top = summarizeLayers(events)[0];
  return top ? `${layerLabel(top.layer)}（${top.events.length} 起）` : "证据不足";
}

function countEarly(events) {
  return events.filter((event) => isEarlyStageRound(event.financingRound)).length;
}

function eventLayer(event) {
  return String(event?.topicClassification?.layer || "待细分").trim() || "待细分";
}

function layerLabel(layer) {
  return LAYER_LABELS[layer] || "待细分";
}

function companyNames(events, limit = 3) {
  const names = uniqueEvents(events).slice(0, limit).map(companyName).filter(Boolean);
  return names.length ? names.join("、") : "暂无代表公司";
}

function companyName(event) {
  return cleanText(event?.companyName || event?.displayName || "未命名公司");
}

function formatConfidence(value) {
  const confidence = Number(value);
  if (!Number.isFinite(confidence) || confidence <= 0) return "低";
  if (confidence >= 0.75) return "高";
  if (confidence >= 0.45) return "中";
  return "低";
}

function thesisStatusLabel(value = "") {
  return ({
    new: "新增",
    strengthened: "增强",
    weakened: "减弱",
    continued: "延续",
    falsified: "证伪",
    initial_baseline: "新增 / 首次建立基线"
  })[value] || "";
}

function uniqueEvents(events) {
  const seen = new Set();
  return (Array.isArray(events) ? events : []).filter((event) => {
    const identity = eventIdentity(event);
    if (!identity || seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

function eventIdentity(event) {
  const normalizedCompanyName = normalizeCompactCompanyName(companyName(event));
  if (normalizedCompanyName) return `company:${normalizedCompanyName}`;
  return cleanText(event?.id || event?.financingDate || "").toLocaleLowerCase();
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function escapeTable(value) {
  return escapeTableCell(cleanText(value));
}

function isPublicUrl(value = "") {
  return /^https?:\/\//i.test(String(value || "").trim());
}

module.exports = {
  buildAiWeeklyResearchFallback,
  selectInvestmentManagerFocusEvents
};
