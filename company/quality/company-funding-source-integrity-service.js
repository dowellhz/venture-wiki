"use strict";

const {
  CURRENT_FINANCING_SECTION,
  FINANCING_HISTORY_SECTION,
  financingDataToMarkdownText,
  getFinancingSectionData,
  normalizeFinancingDataStructure
} = require("../../shared-company/company-financing-data-service.js");
const {
  FINANCING_CONTEXT_PATTERN,
  fundingDateVariants,
  hasFundingDateEvidence
} = require("../../shared-company/funding/funding-date-evidence-service.js");
const {
  classifyCompanyEvidenceSource
} = require("../../shared-company/evidence/company-evidence-source-trust.js");

function sanitizeUnsupportedFundingDates(entry = {}, sources = []) {
  if (entry?.type && entry.type !== "公司") return unchanged(entry);
  const evidenceTexts = collectIndependentSourceTexts(sources);
  if (!evidenceTexts.length) return unchanged(entry);

  const next = cloneEntry(entry);
  const removedDates = new Set();
  sanitizeCompanyIntroRounds(next, evidenceTexts, removedDates);
  sanitizeFormattedSections(next, evidenceTexts, removedDates);
  sanitizeFundingEvents(next, evidenceTexts, removedDates);
  sanitizeFundingDateClaims(next, evidenceTexts, removedDates);

  if (!removedDates.size) return unchanged(entry);
  sanitizeNarrativeFundingDates(next, removedDates);
  rebuildFinancingSections(next);
  return {
    entry: next,
    changed: true,
    removedDates: Array.from(removedDates),
    changes: Array.from(removedDates).map((date) => ({
      field: "funding.date",
      reason: `融资日期「${date}」未在独立来源的融资语境中出现，已清空日期并保留轮次、金额和投资方`
    }))
  };
}

function sanitizeNarrativeFundingDates(entry, removedDates) {
  entry.summary = scrubUnsupportedFundingDates(entry.summary, removedDates);
  entry.companyIntro = scrubUnsupportedFundingDates(entry.companyIntro, removedDates);
  entry.companyIntroData = mapNarrativeValues(entry.companyIntroData, removedDates);
  entry.sections = mapNarrativeValues(entry.sections, removedDates);
}

function mapNarrativeValues(value, removedDates) {
  if (typeof value === "string") return scrubUnsupportedFundingDates(value, removedDates);
  if (Array.isArray(value)) {
    return value.map((item) => mapNarrativeValues(item, removedDates));
  }
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      mapNarrativeValues(item, removedDates)
    ])
  );
}

function scrubUnsupportedFundingDates(value, removedDates) {
  let text = String(value || "");
  const variants = Array.from(removedDates)
    .flatMap((date) => fundingDateVariants(date))
    .filter(Boolean)
    .sort((left, right) => right.length - left.length);
  for (const variant of Array.from(new Set(variants))) {
    const pattern = new RegExp(escapeRegExp(variant), "g");
    text = text.replace(pattern, (match, offset) => {
      const context = text.slice(
        Math.max(0, offset - 100),
        offset + match.length + 100
      );
      return FINANCING_CONTEXT_PATTERN.test(context) ? "" : match;
    });
  }
  return text
    .replace(/([：:，,])\s+([。；;])/g, "$1$2")
    .replace(/[ \t]{2,}/g, " ");
}

function sanitizeCompanyIntroRounds(entry, evidenceTexts, removedDates) {
  const financing = entry.companyIntroData?.financing;
  if (!Array.isArray(financing?.rounds)) return;
  entry.companyIntroData.financing.rounds = financing.rounds.map((round) => (
    sanitizeFundingDateField(round, evidenceTexts, removedDates)
  ));
  delete entry.companyIntroData.financing.sourceRevision;
}

function sanitizeFormattedSections(entry, evidenceTexts, removedDates) {
  for (const section of [CURRENT_FINANCING_SECTION, FINANCING_HISTORY_SECTION]) {
    const structured = getFinancingSectionData(entry, section);
    if (!structured?.rounds?.length) continue;
    const rounds = structured.rounds.map((round) => (
      sanitizeFundingDateField(round, evidenceTexts, removedDates)
    ));
    entry.formattedSections[section] = normalizeFinancingDataStructure({
      ...structured,
      rounds
    }, { section });
  }
}

function sanitizeFundingEvents(entry, evidenceTexts, removedDates) {
  if (!Array.isArray(entry.fundingEvents)) return;
  entry.fundingEvents = entry.fundingEvents.map((event) => (
    sanitizeFundingDateField(event, evidenceTexts, removedDates)
  ));
}

function sanitizeFundingDateClaims(entry, evidenceTexts, removedDates) {
  if (!Array.isArray(entry.fundingClaims)) return;
  entry.fundingClaims = entry.fundingClaims.map((claim) => {
    if (claim?.fieldKey !== "date" || hasFundingDateEvidence(claim.value, evidenceTexts)) return claim;
    const date = cleanText(claim.value);
    if (date) removedDates.add(date);
    return {
      ...claim,
      status: "rejected",
      metadata: {
        ...(claim.metadata || {}),
        rejectionReason: "unsupported_by_independent_source"
      }
    };
  });
}

function sanitizeFundingDateField(value = {}, evidenceTexts, removedDates) {
  const date = cleanText(value.date || value.fundingDate);
  if (!date || hasFundingDateEvidence(date, evidenceTexts)) return { ...value };
  removedDates.add(date);
  const next = { ...value, date: "" };
  if (Object.prototype.hasOwnProperty.call(next, "fundingDate")) next.fundingDate = "";
  return next;
}

function rebuildFinancingSections(entry) {
  const sections = { ...(entry.sections || {}) };
  for (const section of [CURRENT_FINANCING_SECTION, FINANCING_HISTORY_SECTION]) {
    const formatted = entry.formattedSections?.[section];
    const text = financingDataToMarkdownText(formatted, { section });
    sections[section] = text;
  }
  entry.sections = sections;
}

function collectIndependentSourceTexts(sources = []) {
  return (Array.isArray(sources) ? sources : [])
    .filter((source) => classifyCompanyEvidenceSource(source) !== "current_snapshot")
    .filter(hasAuditableSourceIdentity)
    .flatMap((source) => [
      source.parsedText,
      source.extractedMarkdown,
      source.summary,
      ...(Array.isArray(source.publicPages) ? source.publicPages.flatMap((page) => [
        page.rawText,
        page.rawMarkdown,
        page.text,
        page.markdown,
        page.searchSummary,
        page.searchSnippet
      ]) : [])
    ])
    .map((value) => String(value || ""))
    .filter((value) => value.trim());
}

function hasAuditableSourceIdentity(source = {}) {
  if (cleanText(source.id || source.sourceId || source.url || source.sourceUrl)) return true;
  return (Array.isArray(source.publicPages) ? source.publicPages : [])
    .some((page) => cleanText(page?.url || page?.sourceUrl));
}

function cloneEntry(entry) {
  return {
    ...entry,
    sections: { ...(entry.sections || {}) },
    formattedSections: { ...(entry.formattedSections || {}) },
    companyIntroData: {
      ...(entry.companyIntroData || {}),
      financing: entry.companyIntroData?.financing
        ? { ...entry.companyIntroData.financing }
        : undefined
    }
  };
}

function unchanged(entry) {
  return { entry, changed: false, removedDates: [], changes: [] };
}

function cleanText(value) {
  return String(value || "").trim();
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  collectIndependentSourceTexts,
  fundingDateVariants,
  hasAuditableSourceIdentity,
  hasFundingDateEvidence,
  sanitizeUnsupportedFundingDates
};
