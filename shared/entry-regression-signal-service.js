"use strict";

const {
  COMPANY_PROFILE_CORE_SECTIONS
} = require("../shared-company/company-profile-section-contract.js");
const {
  hasSubstantiveSectionValue
} = require("../shared-company/company-profile-projection-service.js");

const CONTENT_COLLAPSE_MIN_BYTES = 1024;
const CONTENT_COLLAPSE_RATIO = 0.5;
const CITATION_COLLAPSE_MIN_COUNT = 4;
const SOURCE_COLLAPSE_MIN_COUNT = 3;

function evaluateEntryRegression({ previous = null, next = {} } = {}) {
  const previousMetrics = buildEntryRegressionMetrics(previous || {});
  const nextMetrics = buildEntryRegressionMetrics(next || {});
  if (!previous) return buildReport(previousMetrics, nextMetrics, []);

  const signals = [];
  addNarrativeLossSignals(signals, previous || {}, next || {});
  addCoreSectionLossSignal(signals, previous || {}, next || {});
  addRatioCollapseSignal(signals, {
    kind: "content_collapse",
    label: "正文体量明显下降",
    previousValue: previousMetrics.contentBytes,
    nextValue: nextMetrics.contentBytes,
    minimum: CONTENT_COLLAPSE_MIN_BYTES,
    ratio: CONTENT_COLLAPSE_RATIO,
    repairTarget: "content"
  });
  addRatioCollapseSignal(signals, {
    kind: "citation_collapse",
    label: "引用数量明显下降",
    previousValue: previousMetrics.citationCount,
    nextValue: nextMetrics.citationCount,
    minimum: CITATION_COLLAPSE_MIN_COUNT,
    ratio: CONTENT_COLLAPSE_RATIO,
    repairTarget: "citations"
  });
  addRatioCollapseSignal(signals, {
    kind: "source_collapse",
    label: "来源数量明显下降",
    previousValue: previousMetrics.sourceCount,
    nextValue: nextMetrics.sourceCount,
    minimum: SOURCE_COLLAPSE_MIN_COUNT,
    ratio: CONTENT_COLLAPSE_RATIO,
    repairTarget: "sourceIds"
  });
  return buildReport(previousMetrics, nextMetrics, signals);
}

function autoRepairEntryRegression({ previous = null, next = {}, report = null } = {}) {
  if (!previous) {
    return { entry: next, repairedFields: [], report: evaluateEntryRegression({ previous, next }) };
  }
  const before = report || evaluateEntryRegression({ previous, next });
  const repairedFields = [];
  for (const signal of before.signals) {
    if (signal.kind === "narrative_loss") {
      restoreField(previous, next, signal.field, repairedFields);
    }
    if (signal.kind === "core_section_loss") {
      next.sections = isPlainObject(next.sections) ? next.sections : {};
      for (const section of signal.fields || []) {
        next.sections[section] = previous.sections?.[section];
        repairedFields.push(`sections.${section}`);
      }
    }
    if (signal.kind === "source_collapse") {
      next.sourceIds = uniqueStrings([
        ...(Array.isArray(previous.sourceIds) ? previous.sourceIds : []),
        ...(Array.isArray(next.sourceIds) ? next.sourceIds : [])
      ]);
      repairedFields.push("sourceIds");
    }
  }
  return {
    entry: next,
    repairedFields: Array.from(new Set(repairedFields)),
    report: evaluateEntryRegression({ previous, next })
  };
}

function buildEntryRegressionMetrics(entry = {}) {
  const sections = isPlainObject(entry.sections) ? entry.sections : {};
  const content = [entry.summary, entry.companyIntro, ...Object.values(sections)]
    .map(normalizeText)
    .filter(Boolean)
    .join("\n");
  const citations = isPlainObject(entry.citations) ? entry.citations : {};
  return {
    contentBytes: Buffer.byteLength(content, "utf8"),
    citationCount: Object.keys(citations).length,
    sourceCount: uniqueStrings(entry.sourceIds).length,
    substantiveCoreSections: entry.type === "公司"
      ? COMPANY_PROFILE_CORE_SECTIONS.filter((section) => hasSubstantiveSectionValue(sections[section]))
      : []
  };
}

function addNarrativeLossSignals(signals, previous, next) {
  for (const [field, label] of [["summary", "摘要"], ["companyIntro", "公司介绍"]]) {
    if (!hasSubstantiveSectionValue(previous[field]) || hasSubstantiveSectionValue(next[field])) continue;
    signals.push({
      kind: "narrative_loss",
      severity: "high",
      blocking: true,
      label: `${label}被清空`,
      field,
      repairTarget: field
    });
  }
}

function addCoreSectionLossSignal(signals, previous, next) {
  if (previous.type !== "公司" && next.type !== "公司") return;
  const lost = COMPANY_PROFILE_CORE_SECTIONS.filter((section) => {
    return hasSubstantiveSectionValue(previous.sections?.[section])
      && !hasSubstantiveSectionValue(next.sections?.[section]);
  });
  if (!lost.length) return;
  signals.push({
    kind: "core_section_loss",
    severity: "high",
    blocking: true,
    label: "公司核心栏目内容丢失",
    fields: lost,
    repairTarget: "sections"
  });
}

function addRatioCollapseSignal(signals, config) {
  if (config.previousValue < config.minimum) return;
  const actualRatio = config.previousValue > 0 ? config.nextValue / config.previousValue : 1;
  if (actualRatio >= config.ratio) return;
  signals.push({
    kind: config.kind,
    severity: "high",
    blocking: true,
    label: config.label,
    previousValue: config.previousValue,
    nextValue: config.nextValue,
    ratio: Number(actualRatio.toFixed(3)),
    threshold: config.ratio,
    repairTarget: config.repairTarget
  });
}

function buildReport(previousMetrics, nextMetrics, signals) {
  return {
    blocking: signals.some((signal) => signal.blocking),
    severity: signals.some((signal) => signal.severity === "high") ? "high" : "none",
    signals,
    previousMetrics,
    nextMetrics
  };
}

function restoreField(previous, next, field, repairedFields) {
  next[field] = previous[field];
  repairedFields.push(field);
}

function uniqueStrings(values) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  CONTENT_COLLAPSE_MIN_BYTES,
  CONTENT_COLLAPSE_RATIO,
  CITATION_COLLAPSE_MIN_COUNT,
  SOURCE_COLLAPSE_MIN_COUNT,
  autoRepairEntryRegression,
  buildEntryRegressionMetrics,
  evaluateEntryRegression
};
