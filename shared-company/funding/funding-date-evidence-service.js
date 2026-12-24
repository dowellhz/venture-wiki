"use strict";

const { normalizeFundingDate } = require("./funding-date-normalizer.js");

const FINANCING_CONTEXT_PATTERN = /融资|获投|募资|投资方|领投|跟投|轮次|增资|funding|financ|raised|raises|round|investor/i;
const ENGLISH_MONTH = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const DATE_PATTERNS = [
  new RegExp(`\\b(?:${ENGLISH_MONTH})\\s+\\d{1,2},?\\s+(?:19|20)\\d{2}\\b`, "gi"),
  new RegExp(`\\b\\d{1,2}\\s+(?:${ENGLISH_MONTH})\\s+(?:19|20)\\d{2}\\b`, "gi"),
  new RegExp(`\\b(?:${ENGLISH_MONTH})\\s+(?:19|20)\\d{2}\\b`, "gi"),
  /\b(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}\b/g,
  /\b(?:19|20)\d{2}[-/.]\d{1,2}\b/g,
  /(?:19|20)\d{2}年\s*\d{1,2}月(?:\s*\d{1,2}日)?/g,
  /(?:19|20)\d{2}年\s*(?:初|中|末)/g,
  /(?:19|20)\d{2}年/g,
  /\b(?:19|20)\d{2}\b/g
];

function hasFundingDateEvidence(value, evidenceTexts = [], {
  requireFundingContext = true,
  contextWindow = 140,
  preserveUnknown = true
} = {}) {
  const target = normalizeFundingDate(value);
  if (!target.value) return false;
  if (target.precision === "unknown") return preserveUnknown;
  return (Array.isArray(evidenceTexts) ? evidenceTexts : [evidenceTexts]).some((text) => (
    findCompatibleFundingDateMention(String(text || ""), target, {
      requireFundingContext,
      contextWindow
    }) !== null
  ));
}

function findCompatibleFundingDateMention(text, target, {
  requireFundingContext = true,
  contextWindow = 140
} = {}) {
  for (const mention of extractFundingDateMentions(text)) {
    if (!fundingDateEvidenceSupports(target, mention.normalized)) continue;
    const context = text.slice(
      Math.max(0, mention.index - contextWindow),
      Math.min(text.length, mention.index + mention.text.length + contextWindow)
    );
    if (!requireFundingContext || FINANCING_CONTEXT_PATTERN.test(context)) return mention;
  }
  return null;
}

function extractFundingDateMentions(text = "") {
  const source = String(text || "");
  const byLocation = new Map();
  for (const pattern of DATE_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) {
      const normalized = normalizeFundingDate(match[0]);
      if (!normalized.value || normalized.precision === "unknown") continue;
      const key = `${match.index}:${match[0].length}`;
      if (!byLocation.has(key)) {
        byLocation.set(key, {
          text: match[0],
          index: match.index,
          normalized
        });
      }
    }
  }
  const ordered = Array.from(byLocation.values()).sort((left, right) => (
    left.index - right.index || right.text.length - left.text.length
  ));
  return ordered.filter((mention, index) => !ordered.slice(0, index).some((earlier) => (
    earlier.index <= mention.index
      && earlier.index + earlier.text.length >= mention.index + mention.text.length
  )));
}

function fundingDatesCompatible(left, right) {
  const a = normalizeDateInput(left);
  const b = normalizeDateInput(right);
  if (!a.value || !b.value || a.precision === "unknown" || b.precision === "unknown") return false;
  const precision = lessPreciseFundingDate(a, b);
  if (precision === "year") return a.value.slice(0, 4) === b.value.slice(0, 4);
  if (precision === "month" || precision === "period") return a.value.slice(0, 7) === b.value.slice(0, 7);
  return a.value === b.value;
}

function fundingDateEvidenceSupports(target, evidence) {
  const expected = normalizeDateInput(target);
  const observed = normalizeDateInput(evidence);
  const rank = { year: 1, period: 2, month: 2, day: 3 };
  if (!expected.value || !observed.value
    || expected.precision === "unknown" || observed.precision === "unknown") return false;
  if ((rank[observed.precision] || 0) < (rank[expected.precision] || 0)) return false;
  if (expected.precision === "year") return expected.value.slice(0, 4) === observed.value.slice(0, 4);
  if (expected.precision === "month" || expected.precision === "period") {
    return expected.value.slice(0, 7) === observed.value.slice(0, 7);
  }
  return expected.value === observed.value;
}

function fundingDateVariants(value) {
  const date = normalizeDateInput(value);
  if (!date.value || date.precision === "unknown") return [];
  const [year, month = "", day = ""] = date.value.split("-");
  const monthNumber = month ? String(Number(month)) : "";
  const dayNumber = day ? String(Number(day)) : "";
  const englishMonth = month ? monthName(Number(month)) : "";
  if (date.precision === "day") {
    return [
      `${year}-${month}-${day}`,
      `${year}/${monthNumber}/${dayNumber}`,
      `${year}.${monthNumber}.${dayNumber}`,
      `${year}年${monthNumber}月${dayNumber}日`,
      englishMonth ? `${englishMonth} ${dayNumber}, ${year}` : "",
      englishMonth ? `${dayNumber} ${englishMonth} ${year}` : ""
    ].filter(Boolean);
  }
  if (date.precision === "month" || date.precision === "period") {
    return [
      `${year}-${month}`,
      `${year}/${monthNumber}`,
      `${year}.${monthNumber}`,
      `${year}年${monthNumber}月`,
      englishMonth ? `${englishMonth} ${year}` : ""
    ].filter(Boolean);
  }
  return [year, `${year}年`];
}

function normalizeDateInput(value) {
  return value && typeof value === "object" && value.value
    ? value
    : normalizeFundingDate(value);
}

function lessPreciseFundingDate(left, right) {
  const rank = { year: 1, period: 2, month: 2, day: 3 };
  return (rank[left.precision] || 0) <= (rank[right.precision] || 0)
    ? left.precision
    : right.precision;
}

function monthName(month) {
  return [
    "", "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ][month] || "";
}

module.exports = {
  FINANCING_CONTEXT_PATTERN,
  extractFundingDateMentions,
  findCompatibleFundingDateMention,
  fundingDateVariants,
  fundingDateEvidenceSupports,
  fundingDatesCompatible,
  hasFundingDateEvidence
};
