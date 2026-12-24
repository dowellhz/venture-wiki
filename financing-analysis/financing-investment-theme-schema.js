"use strict";

const { Result } = require("../shared/result.js");
const {
  CORE_SECTIONS,
  DYNAMIC_LENSES,
  EVIDENCE_LEVELS,
  FRAMEWORK_ID,
  getFinancingAnalysisCadence
} = require("./financing-investment-analysis-framework.js");

const DIMENSIONS = new Set([
  "technology", "product", "customer", "business_model", "commercialization",
  "financing_stage", "capital_behavior", "value_chain", "geography", "regulation", "supply_chain"
]);
const MATURITIES = new Set(["candidate_new_direction", "existing_direction_shift", "established", "uncertain"]);
const CONCLUSION_STRENGTHS = new Set(["low", "medium", "high"]);
const THESIS_STATUSES = new Set(["new", "strengthened", "weakened", "continued", "falsified", "initial_baseline"]);

function normalizeFinancingInvestmentThemeAnalysis(raw = {}, {
  events = [],
  reportKind = "weekly",
  variant = "compare",
  hasHistoricalBaseline = false,
  hasExternalResearch = false,
  generatedAt = ""
} = {}) {
  const cadence = getFinancingAnalysisCadence(reportKind);
  const eventMap = buildEventMap(events);
  const warnings = [];
  const candidates = [];
  const rawCandidates = normalizeArray(raw.insightCandidates).length
    ? normalizeArray(raw.insightCandidates)
    : normalizeArray(raw.themes);
  for (const [index, candidate] of rawCandidates.entries()) {
    if (candidates.length >= cadence.maxInsightCandidates) break;
    const normalized = normalizeTheme(candidate, {
      index,
      eventMap,
      hasHistoricalBaseline,
      hasExternalResearch,
      warnings
    });
    if (normalized) candidates.push(normalized);
  }
  const rankedCandidates = rankInsightCandidates(candidates).map((candidate, index) => ({
    ...candidate,
    rank: index + 1,
    selected: index < cadence.maxThemes
  }));
  const themes = rankedCandidates.filter((candidate) => candidate.selected);
  if (events.length && !rankedCandidates.length) warnings.push("结构化模型未生成满足深度分析证据规则的投资主题");
  return Result.ok({
    analysis: {
      version: "3",
      frameworkId: FRAMEWORK_ID,
      status: events.length ? "generated" : "empty",
      reportKind: cadence.reportKind,
      variant: cleanText(variant, 40) || "compare",
      evidenceScope: hasHistoricalBaseline ? "current_and_historical" : "current_window",
      hasHistoricalBaseline: Boolean(hasHistoricalBaseline),
      coreSections: [...CORE_SECTIONS],
      cadence,
      sampleAssessment: normalizeSampleAssessment(raw.sampleAssessment, events, hasHistoricalBaseline),
      capitalStructure: normalizeCapitalStructure(raw.capitalStructure),
      selectedLenses: normalizeSelectedLenses(raw.selectedLenses, cadence.maxLenses),
      insightQuality: summarizeInsightCandidates(rankedCandidates),
      insightCandidates: rankedCandidates,
      themes,
      warnings: uniqueStrings([...normalizeStringList(raw.warnings, 8, 300), ...warnings]),
      generatedAt: cleanText(generatedAt, 80)
    }
  });
}

function buildUnavailableFinancingInvestmentThemeAnalysis({
  reportKind = "weekly",
  variant = "compare",
  events = [],
  warning = "投资分析规划模型不可用",
  generatedAt = ""
} = {}) {
  const cadence = getFinancingAnalysisCadence(reportKind);
  return {
    version: "3",
    frameworkId: FRAMEWORK_ID,
    status: "unavailable",
    reportKind: cadence.reportKind,
    variant: cleanText(variant, 40) || "compare",
    evidenceScope: "current_window",
    hasHistoricalBaseline: false,
    coreSections: [...CORE_SECTIONS],
    cadence,
    sampleAssessment: normalizeSampleAssessment({}, events, false),
    capitalStructure: normalizeCapitalStructure({}),
    selectedLenses: [],
    insightQuality: summarizeInsightCandidates([]),
    insightCandidates: [],
    themes: [],
    warnings: [cleanText(warning, 500) || "投资分析规划模型不可用"],
    generatedAt: cleanText(generatedAt, 80)
  };
}

function filterFinancingInvestmentThemesForEvents(analysis = {}, events = []) {
  const currentCandidates = Array.isArray(analysis?.insightCandidates) && analysis.insightCandidates.length
    ? analysis.insightCandidates
    : analysis?.themes;
  if (!Array.isArray(currentCandidates) || !currentCandidates.length) return analysis;
  const safeEventIds = new Set(events.map(eventIdentity).filter(Boolean));
  const retainedCandidates = currentCandidates.filter((theme) => (
    Array.isArray(theme.eventIds) && theme.eventIds.length && theme.eventIds.every((eventId) => safeEventIds.has(eventId))
  ));
  const normalized = normalizeFinancingInvestmentThemeAnalysis({
    ...analysis,
    insightCandidates: retainedCandidates,
    themes: []
  }, {
    events,
    reportKind: analysis.reportKind,
    variant: analysis.variant,
    hasHistoricalBaseline: analysis.hasHistoricalBaseline,
    generatedAt: analysis.generatedAt
  });
  if (!normalized.ok) return analysis;
  const removed = currentCandidates.length - normalized.analysis.insightCandidates.length;
  return {
    ...normalized.analysis,
    warnings: uniqueStrings([
      ...(analysis.warnings || []),
      ...(normalized.analysis.warnings || []),
      ...(removed ? [`实体隔离后已移除 ${removed} 个失去有效事件证据的投资主题`] : [])
    ])
  };
}

function normalizeTheme(candidate = {}, { index, eventMap, hasHistoricalBaseline, hasExternalResearch, warnings }) {
  if (!candidate || typeof candidate !== "object") return null;
  const eventIds = uniqueStrings(normalizeArray(candidate.eventIds)
    .map((value) => cleanText(value, 240))
    .filter((eventId) => eventMap.has(eventId)));
  if (!eventIds.length) {
    warnings.push(`主题 ${index + 1} 未引用报告样本事件，已丢弃`);
    return null;
  }
  const signalType = eventIds.length >= 2 ? "commonality" : "notable_signal";
  const dimensions = uniqueStrings(normalizeArray(candidate.commonalityDimensions)
    .map((value) => cleanText(value, 50)).filter((value) => DIMENSIONS.has(value)));
  const sharedPattern = cleanText(candidate.sharedPattern, 900);
  const oneSentenceThesis = cleanText(candidate.oneSentenceThesis || candidate.trendInterpretation, 1000);
  const causalChain = normalizeStringList(candidate.causalChain || candidate.whyNowHypotheses, 6, 500);
  const commercialMechanism = cleanText(candidate.commercialMechanism, 800);
  const winnerArchetype = cleanText(candidate.winnerArchetype, 800);
  const investorImplication = cleanText(candidate.investorImplication, 900);
  const counterEvidence = normalizeStringList(candidate.counterEvidence || candidate.counterSignals, 6, 500);
  const invalidationConditions = normalizeStringList(
    candidate.invalidationConditions || candidate.falsifiers || counterEvidence,
    6,
    500
  );
  if (!dimensions.length || !sharedPattern || !oneSentenceThesis || causalChain.length < 2
    || !commercialMechanism || !winnerArchetype || !investorImplication || !counterEvidence.length) {
    warnings.push(`主题 ${index + 1} 缺少共性、因果链、商业机制、赢家形态、投资含义或反向证据，已丢弃`);
    return null;
  }
  const requestedMaturity = MATURITIES.has(candidate.maturity) ? candidate.maturity : "uncertain";
  const maturity = !hasHistoricalBaseline && requestedMaturity === "established" ? "uncertain" : requestedMaturity;
  if (maturity !== requestedMaturity) warnings.push(`主题 ${index + 1} 缺少历史基线，已将 established 降级为 uncertain`);
  const requestedEvidence = EVIDENCE_LEVELS.includes(candidate.evidenceLevel) ? candidate.evidenceLevel : "sample";
  const evidenceLevel = normalizeEvidenceLevel(requestedEvidence, { hasHistoricalBaseline, hasExternalResearch });
  if (evidenceLevel !== requestedEvidence) warnings.push(`主题 ${index + 1} 的证据等级已降级为 ${evidenceLevel}`);
  const companyNames = eventIds.map((eventId) => eventMap.get(eventId)?.companyName).filter(Boolean);
  const normalized = {
    id: cleanText(candidate.id, 100) || `theme_${index + 1}`,
    name: cleanText(candidate.name, 120) || `投资主题 ${index + 1}`,
    claimScope: "analysis",
    signalType,
    evidenceLevel,
    maturity,
    confidence: normalizeConfidence(candidate.confidence, { hasHistoricalBaseline, hasExternalResearch }),
    eventIds,
    companyNames: uniqueStrings(companyNames),
    commonalityDimensions: dimensions,
    observation: cleanText(candidate.observation || sharedPattern, 900),
    interpretation: cleanText(candidate.interpretation || oneSentenceThesis, 1000),
    sharedPattern,
    oneSentenceThesis,
    historicalComparison: cleanText(candidate.historicalComparison, 800),
    priorThesisStatus: THESIS_STATUSES.has(candidate.priorThesisStatus)
      ? candidate.priorThesisStatus
      : (hasHistoricalBaseline ? "new" : "initial_baseline"),
    priorThemeName: cleanText(candidate.priorThemeName, 160),
    confidenceChange: cleanText(candidate.confidenceChange, 500),
    causalChain,
    commercialMechanism,
    valueCapture: cleanText(candidate.valueCapture || commercialMechanism, 900),
    winnerArchetype,
    potentialMoats: normalizeStringList(candidate.potentialMoats, 6, 300),
    investorImplication,
    counterEvidence,
    invalidationConditions,
    industryResearchQuestions: normalizeStringList(candidate.industryResearchQuestions, 8, 400),
    researchBrief: normalizeResearchBrief(candidate.researchBrief),
    trendInterpretation: oneSentenceThesis,
    whyNowHypotheses: causalChain,
    counterSignals: counterEvidence,
    trackingTriggers: []
  };
  return {
    ...normalized,
    qualityAssessment: scoreInsightCandidate(normalized, candidate.qualityAssessment)
  };
}

function rankInsightCandidates(candidates = []) {
  return [...candidates].sort((left, right) => (
    Number(right.qualityAssessment?.overall || 0) - Number(left.qualityAssessment?.overall || 0)
  ));
}

function summarizeInsightCandidates(candidates = []) {
  const selected = candidates.filter((candidate) => candidate.selected);
  const scores = selected.map((candidate) => Number(candidate.qualityAssessment?.overall || 0));
  const lowScoreCount = scores.filter((score) => score < 3).length;
  return {
    candidateCount: candidates.length,
    selectedCount: selected.length,
    averageSelectedScore: scores.length
      ? Number((scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(2))
      : 0,
    lowScoreCount,
    warnings: lowScoreCount
      ? [`${lowScoreCount} 条入选 insight 评分低于 3/5，交由深度研究定点增强，不阻止报告生成`]
      : []
  };
}

function scoreInsightCandidate(candidate = {}, requested = {}) {
  const defaults = {
    novelty: 3,
    reasoningCompleteness: completenessScore([
      candidate.causalChain?.length >= 3,
      candidate.commercialMechanism,
      candidate.valueCapture,
      candidate.investorImplication,
      candidate.invalidationConditions?.length
    ]),
    investmentRelevance: completenessScore([
      candidate.investorImplication,
      candidate.valueCapture,
      candidate.winnerArchetype,
      candidate.potentialMoats?.length,
      candidate.commercialMechanism
    ]),
    crossEventSynthesis: candidate.eventIds?.length >= 3 ? 5 : candidate.eventIds?.length === 2 ? 4 : 2,
    falsifiability: candidate.invalidationConditions?.length >= 2 ? 5 : 4
  };
  const scores = Object.fromEntries(Object.entries(defaults).map(([key, fallback]) => [
    key,
    normalizeScore(requested?.[key], fallback)
  ]));
  const overall = Number((Object.values(scores).reduce((sum, value) => sum + value, 0) / 5).toFixed(2));
  const warnings = Object.entries(scores)
    .filter(([, value]) => value < 3)
    .map(([key]) => `insight ${key} 评分偏低，交由深度研究增强，不阻止报告生成`);
  return { ...scores, overall, warnings };
}

function completenessScore(checks = []) {
  const count = checks.filter(Boolean).length;
  return Number(Math.min(5, 2 + (count * 0.6)).toFixed(1));
}

function normalizeScore(value, fallback) {
  const score = Number(value);
  if (!Number.isFinite(score)) return fallback;
  return Number(Math.max(0, Math.min(5, score)).toFixed(1));
}

function normalizeSampleAssessment(value = {}, events = [], hasHistoricalBaseline = false) {
  const requested = CONCLUSION_STRENGTHS.has(value?.allowedConclusionStrength) ? value.allowedConclusionStrength : "low";
  const maxStrength = events.length < 5 ? "low" : hasHistoricalBaseline ? "high" : "medium";
  return {
    eventCount: events.length,
    dataLimitations: normalizeStringList(value?.dataLimitations, 8, 400),
    distortions: normalizeStringList(value?.distortions, 8, 400),
    allowedConclusionStrength: lowerStrength(requested, maxStrength)
  };
}

function normalizeCapitalStructure(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    stagePattern: cleanText(source.stagePattern, 700),
    amountPattern: cleanText(source.amountPattern, 700),
    geographyPattern: cleanText(source.geographyPattern, 700),
    investorPattern: cleanText(source.investorPattern, 700),
    historicalChanges: normalizeStringList(source.historicalChanges, 6, 500),
    interpretation: cleanText(source.interpretation, 900)
  };
}

function normalizeSelectedLenses(values = [], limit = 4) {
  return normalizeArray(values).flatMap((value) => {
    const id = cleanText(value?.id, 80);
    if (!DYNAMIC_LENSES.includes(id)) return [];
    return [{
      id,
      reason: cleanText(value.reason, 500),
      requiredEvidence: normalizeStringList(value.requiredEvidence, 6, 300)
    }];
  }).filter((value, index, list) => list.findIndex((item) => item.id === value.id) === index).slice(0, limit);
}

function normalizeResearchBrief(value = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    definitionQuestions: normalizeStringList(source.definitionQuestions, 4, 400),
    demandQuestions: normalizeStringList(source.demandQuestions, 4, 400),
    valueChainQuestions: normalizeStringList(source.valueChainQuestions, 4, 400),
    commercializationQuestions: normalizeStringList(source.commercializationQuestions, 4, 400),
    competitionQuestions: normalizeStringList(source.competitionQuestions, 4, 400),
    preferredSourceTypes: normalizeStringList(source.preferredSourceTypes, 8, 120)
  };
}

function buildEventMap(events = []) {
  return new Map(normalizeArray(events).flatMap((event) => {
    const eventId = eventIdentity(event);
    return eventId ? [[eventId, { companyName: cleanText(event.companyName || event.displayName, 200), event }]] : [];
  }));
}

function eventIdentity(event = {}) {
  return cleanText(event?.id || event?.radarCandidateId || event?.entryId, 240);
}

function normalizeEvidenceLevel(value, { hasHistoricalBaseline, hasExternalResearch }) {
  if (value === "researched" && !hasExternalResearch) return hasHistoricalBaseline ? "historical" : "sample";
  if (value === "historical" && !hasHistoricalBaseline) return "sample";
  return value === "fact" ? "sample" : value;
}

function normalizeConfidence(value, { hasHistoricalBaseline, hasExternalResearch }) {
  const confidence = Math.max(0, Math.min(1, Number(value) || 0));
  const ceiling = hasExternalResearch ? 1 : hasHistoricalBaseline ? 0.9 : 0.75;
  return Number(Math.min(confidence, ceiling).toFixed(2));
}

function lowerStrength(requested, maximum) {
  const rank = { low: 1, medium: 2, high: 3 };
  return rank[requested] <= rank[maximum] ? requested : maximum;
}

function normalizeStringList(value, limit, maxLength) {
  return uniqueStrings(normalizeArray(value).map((item) => cleanText(item, maxLength)).filter(Boolean)).slice(0, limit);
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

function cleanText(value, maxLength = 1000) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.filter(Boolean)));
}

module.exports = {
  buildUnavailableFinancingInvestmentThemeAnalysis,
  filterFinancingInvestmentThemesForEvents,
  normalizeFinancingInvestmentThemeAnalysis
};
