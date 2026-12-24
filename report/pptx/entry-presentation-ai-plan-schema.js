"use strict";

const {
  comparablePresentationText,
  extractPresentationNumericTokens
} = require("./presentation-grounding-tokens.js");

const { Result } = require("../../shared/result.js");
const {
  composeVcStorySlides
} = require("./entry-presentation-vc-storyboard-builder.js");
const {
  VC_PRESENTATION_DESIGN_PLAYBOOK,
  VC_PRESENTATION_DESIGN_VERSION
} = require("./presentation-vc-design-playbook.js");
const {
  normalizeFinalPresentationPlan
} = require("./presentation-plan-finalizer.js");
const {
  equivalentPresentationText,
  isPresentationTitleWithinBudget
} = require("./presentation-title-policy.js");

const VC_PRESENTATION_PROFILE = "vc-light";
const MAX_PRESENTATION_SLIDES = VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumSlides;
const MAX_CONTENT_SLIDES = 25;
const ALLOWED_CONTENT_KINDS = new Set(["thesis", "metrics", "bullets", "chart", "table", "deal"]);

function normalizeAiPresentationPlan(raw = {}, context = {}) {
  const entry = context.entry || {};
  const basisPlan = context.basisPlan || { slides: [] };
  const sourceDocument = context.sourceDocument || { sourceText: "", references: {} };
  const analyticsDataset = sourceDocument.analyticsDataset || {};
  const sourceSlides = (basisPlan.slides || []).filter((slide) => slide.kind === "sources");
  const contentBudget = Math.max(1, MAX_PRESENTATION_SLIDES - 1 - sourceSlides.length);
  const normalized = (Array.isArray(raw.slides) ? raw.slides : [])
    .map((slide) => normalizeContentSlide(slide, sourceDocument))
    .filter(Boolean)
    .slice(0, Math.min(contentBudget, MAX_CONTENT_SLIDES));
  const minimumContentSlides = Math.min(8, Math.max(5, sourceDocument.sections?.length || 0));
  if (normalized.length < minimumContentSlides) {
    return Result.fail(`AI PPT 规划有效内容页不足：${normalized.length}`);
  }
  const title = cleanText(entry.title || basisPlan.title || "Enterprise Wiki 报告", 90);
  const centralTakeaway = cleanText(raw.centralTakeaway || entry.summary || "", 180);
  const cover = {
    kind: "cover",
    title,
    subtitle: centralTakeaway,
    tags: [entry.type, entry.status].map((value) => cleanText(value, 16)).filter(Boolean),
    generatedAt: basisPlan.generatedAt || context.generatedAt || new Date().toISOString()
  };
  const slides = composeVcStorySlides({
    cover,
    aiSlides: normalized,
    sourceSlides,
    dataset: analyticsDataset,
    maximum: MAX_PRESENTATION_SLIDES
  });
  return normalizeFinalPresentationPlan({
      ...basisPlan,
      schemaVersion: 3,
      profile: VC_PRESENTATION_PROFILE,
      designPlaybookVersion: VC_PRESENTATION_DESIGN_VERSION,
      planningMode: "structured-ai",
      title,
      centralTakeaway,
      presentationWarnings: [],
      slides
  }, { entry });
}

function normalizeContentSlide(slide = {}, sourceDocument = {}) {
  const kind = String(slide.kind || "").trim();
  if (!ALLOWED_CONTENT_KINDS.has(kind)) return null;
  const evidenceSnippets = normalizeEvidenceSnippets(slide.evidenceSnippets, sourceDocument.sourceText);
  if (!evidenceSnippets.length) return null;
  const evidenceRefs = normalizeEvidenceRefs(slide.evidenceRefs, sourceDocument.references);
  const title = cleanText(slide.title, 72);
  if (!isPresentationTitleWithinBudget(title, VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumTitleVisualUnits)) {
    return null;
  }
  const shared = {
    kind,
    title,
    kicker: cleanText(slide.kicker || "VC VIEW", 28),
    takeaway: cleanText(slide.takeaway, 180),
    role: normalizeRole(slide.role),
    layoutIntent: slide.layoutIntent,
    visualGroupId: slide.visualGroupId,
    continuation: slide.continuation,
    evidenceSnippets,
    evidenceRefs
  };
  if (!shared.title) return null;
  let normalized = null;
  if (kind === "thesis") normalized = normalizeThesisSlide(slide, shared);
  else if (kind === "metrics") normalized = normalizeMetricsSlide(slide, shared, evidenceSnippets);
  else if (kind === "chart") normalized = normalizeChartSlide(slide, shared, evidenceSnippets);
  else if (kind === "table") normalized = normalizeTableSlide(slide, shared);
  else if (kind === "deal") normalized = normalizeDealSlide(slide, shared);
  else normalized = normalizeBulletSlide(slide, shared);
  if (!normalized) return null;
  const repaired = removeUnsupportedNumericClaims(normalized, evidenceSnippets.join(" "));
  return repaired && numericClaimsSupported(repaired, evidenceSnippets.join(" ")) ? repaired : null;
}

function normalizeRole(value) {
  return ["market", "trend", "deal", "implication", "risk"].includes(String(value || ""))
    ? String(value)
    : "";
}

function normalizeThesisSlide(slide, shared) {
  let statement = cleanText(slide.statement || slide.takeaway, 240);
  const support = normalizeStringList(slide.support || slide.bullets, 4, 120);
  if (equivalentPresentationText(shared.title, statement)) {
    const takeaway = cleanText(shared.takeaway, 180);
    statement = !equivalentPresentationText(shared.title, takeaway) ? takeaway : "";
  }
  if (!statement && support.length > 1) statement = support.shift();
  if (!statement || !support.length) return null;
  return { ...shared, statement, support };
}

function normalizeMetricsSlide(slide, shared, evidenceSnippets) {
  const maximum = VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumMetrics;
  const metrics = (Array.isArray(slide.metrics) ? slide.metrics : []).map((metric) => ({
    label: cleanText(metric?.label, 24),
    value: cleanText(metric?.value, 28),
    detail: cleanText(metric?.detail, 54)
  })).filter((metric) => (
    metric.label
    && metric.value
    && numericClaimsSupported(metric, evidenceSnippets.join(" "))
  )).slice(0, maximum);
  if (metrics.length < 2) return null;
  return { ...shared, metrics };
}

function normalizeBulletSlide(slide, shared) {
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  const bullets = normalizeStringList(slide.bullets, density.maximumBullets, density.maximumBulletChars);
  if (!bullets.length) return null;
  return { ...shared, bullets };
}

function normalizeChartSlide(slide, shared, evidenceSnippets) {
  const chartType = ["bar", "column", "doughnut", "line"].includes(slide.chartType)
    ? slide.chartType
    : "bar";
  const series = (Array.isArray(slide.series) ? slide.series : []).map((item) => ({
    name: cleanText(item?.name || "事件数", 24),
    labels: normalizeStringList(item?.labels, 8, 24),
    values: (Array.isArray(item?.values) ? item.values : []).map(Number).slice(0, 8)
  })).filter((item) => (
    item.labels.length >= 2
    && item.labels.length === item.values.length
    && item.values.every((value) => Number.isFinite(value) && value >= 0)
  )).slice(0, 2);
  if (!series.length || !chartValuesSupported(series, evidenceSnippets)) return null;
  return { ...shared, chartType, series };
}

function normalizeTableSlide(slide, shared) {
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  const headers = normalizeStringList(slide.headers, density.maximumTableColumns, 24);
  const rows = (Array.isArray(slide.rows) ? slide.rows : []).map((row) => (
    Array.from({ length: headers.length }, (_value, index) => cleanText(row?.[index] || "-", 46))
  )).filter((row) => row.some((cell) => cell && cell !== "-")).slice(0, density.maximumTableRows);
  if (headers.length < 2 || !rows.length) return null;
  return { ...shared, headers, rows };
}

function normalizeDealSlide(slide, shared) {
  const company = cleanText(slide.company, 40);
  const thesis = cleanText(slide.thesis || slide.takeaway, 220);
  if (!company || !thesis) return null;
  return {
    ...shared,
    company,
    round: cleanText(slide.round, 28),
    amount: cleanText(slide.amount, 32),
    thesis,
    highlights: normalizeStringList(slide.highlights || slide.bullets, 3, 100),
    risks: normalizeStringList(slide.risks, 2, 100)
  };
}

function removeUnsupportedNumericClaims(slide = {}, evidence = "") {
  if (!numericValueSupported(slide.title, evidence)) return null;
  const repaired = {
    ...slide,
    kicker: numericValueSupported(slide.kicker, evidence) ? slide.kicker : "",
    takeaway: numericValueSupported(slide.takeaway, evidence) ? slide.takeaway : ""
  };
  if (slide.kind === "thesis") {
    if (!numericValueSupported(slide.statement, evidence)) return null;
    repaired.support = filterNumericClaims(slide.support, evidence);
    return repaired.support.length ? repaired : null;
  }
  if (slide.kind === "bullets") {
    repaired.bullets = filterNumericClaims(slide.bullets, evidence);
    return repaired.bullets.length ? repaired : null;
  }
  if (slide.kind === "table") {
    if (!numericValueSupported(slide.headers, evidence)) return null;
    repaired.rows = (slide.rows || []).filter((row) => numericValueSupported(row, evidence));
    return repaired.rows.length ? repaired : null;
  }
  if (slide.kind === "deal") {
    if (!numericValueSupported(slide.company, evidence) || !numericValueSupported(slide.thesis, evidence)) return null;
    repaired.round = numericValueSupported(slide.round, evidence) ? slide.round : "";
    repaired.amount = numericValueSupported(slide.amount, evidence) ? slide.amount : "";
    repaired.highlights = filterNumericClaims(slide.highlights, evidence);
    repaired.risks = filterNumericClaims(slide.risks, evidence);
  }
  return repaired;
}

function filterNumericClaims(values = [], evidence = "") {
  return (Array.isArray(values) ? values : []).filter((value) => numericValueSupported(value, evidence));
}

function normalizeEvidenceSnippets(values, sourceText = "") {
  const normalizedSource = comparablePresentationText(sourceText);
  return normalizeStringList(values, 6, 240).filter((snippet) => (
    comparablePresentationText(snippet).length >= 8
      && normalizedSource.includes(comparablePresentationText(snippet))
  ));
}

function normalizeEvidenceRefs(values, references = {}) {
  const allowed = new Set([
    ...(references.citationCodes || []),
    ...(references.sourceIds || [])
  ].map(String));
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim())))
    .filter((value) => allowed.has(value))
    .slice(0, 8);
}

function chartValuesSupported(series, evidenceSnippets) {
  const evidence = evidenceSnippets.join(" ").replaceAll(",", "");
  return series.every((item) => item.values.every((value) => (
    evidence.includes(String(value))
  )));
}

function numericClaimsSupported(slide, sourceText) {
  const visible = { ...slide };
  delete visible.evidenceSnippets;
  delete visible.evidenceRefs;
  delete visible.layoutIntent;
  delete visible.visualGroupId;
  delete visible.continuation;
  delete visible.slideId;
  return numericValueSupported(visible, sourceText);
}

function numericValueSupported(value, sourceText) {
  const sourceNumbers = new Set(extractPresentationNumericTokens(sourceText));
  return extractPresentationNumericTokens(JSON.stringify(value ?? ""))
    .every((token) => sourceNumbers.has(token));
}

function normalizeStringList(values, maximum, charLimit) {
  return (Array.isArray(values) ? values : [])
    .map((value) => cleanText(value, charLimit))
    .filter(Boolean)
    .slice(0, maximum);
}

function cleanText(value, maximum = 160) {
  const text = String(value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
}

module.exports = {
  ALLOWED_CONTENT_KINDS,
  MAX_PRESENTATION_SLIDES,
  VC_PRESENTATION_PROFILE,
  normalizeAiPresentationPlan
};
