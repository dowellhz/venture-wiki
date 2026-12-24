"use strict";

const { cleanFundingRoundLabel } = require("../../shared-company/funding/funding-round-normalizer.js");
const { normalizeInvestorEntities } = require("../../shared-company/funding/investor-entity-normalizer.js");
const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../../shared/source-url-identity.js");
const {
  isCumulativeFundingAmount,
  normalizeFundingAmountScope
} = require("../../shared-company/funding/funding-amount-scope.js");
const {
  hasFundingDateEvidence
} = require("../../shared-company/funding/funding-date-evidence-service.js");
const {
  normalizeFundingDate
} = require("../../shared-company/funding/funding-date-normalizer.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

function createFundingEventBuilder({
  sourceStrengthRank,
  normalizeText
} = {}) {
  const rankSourceStrength = requireDependency(sourceStrengthRank, "sourceStrengthRank");
  const normalize = requireDependency(normalizeText, "normalizeText");

  function buildFundingEvents(candidate = {}, evidence = [], aiPatch = null, context = {}) {
    const aiEvents = normalizeAiFundingEvents(aiPatch?.fundingEvents, candidate, context.pages);
    if (isCumulativeFundingAmount(candidate)) return aiEvents;
    const amount = isCumulativeFundingAmount(candidate)
      ? ""
      : candidate.fundingAmount || evidenceValue(evidence, "fundingAmount");
    const round = candidate.fundingRound || evidenceValue(evidence, "fundingRound");
    const investors = candidate.investors || evidenceValue(evidence, "investors");
    const source = bestEvidence(evidence.filter((item) => ["fundingAmount", "fundingRound", "investors", "source"].includes(item.field)));
    const sourceUrl = publicSourceUrl(source?.sourceUrl) || publicSourceUrl(candidate.sourceUrl);
    if (![amount, round, investors].some((value) => String(value || "").trim())) return aiEvents;
    const baseEvent = {
      amount: amount || "",
      round: cleanFundingRoundLabel(round),
      date: candidate.fundingDate || "",
      investors: Array.isArray(investors) ? investors.join(", ") : (investors || ""),
      sourceUrl,
      sourceTitle: source?.sourceTitle || (sourceUrl && sourceUrl === publicSourceUrl(candidate.sourceUrl) ? candidate.sourceTitle : ""),
      sourceType: source?.sourceType || "",
      sourceStrength: source?.sourceStrength || candidate.sourceStrength || "",
      confidence: fieldConfidenceLabel(evidence.filter((item) => ["fundingAmount", "fundingRound", "investors"].includes(item.field))),
      updatedAt: candidate.updatedAt || ""
    };
    return mergeFundingEvents([baseEvent], aiEvents);
  }

  function publicSourceUrl(value = "") {
    const text = String(value || "").trim();
    return /^https?:\/\//i.test(text) ? text : "";
  }

  function normalizeAiFundingEvents(events = [], candidate = {}, pages = []) {
    if (!Array.isArray(events)) return [];
    return events
      .map((event) => normalizeAiFundingEvent(event, candidate, normalize))
      .filter((event) => !isCumulativeFundingAmount(event))
      .map((event) => cleanFundingEventBySourceSupport(event, pages))
      .filter(Boolean)
      .filter((event) => event.sourceUrl && [
        event.amount,
        event.round,
        event.date,
        event.investors,
        participantNames(event.debtProviders),
        participantNames(event.otherParticipants)
      ].some(Boolean))
      .slice(0, 12);
  }

  function evidenceValue(evidence = [], field) {
    const best = bestEvidence(evidence.filter((item) => item.field === field));
    return best?.value || "";
  }

  function bestEvidence(items = []) {
    return items.slice().sort((a, b) => {
      const strength = rankSourceStrength(b.sourceStrength) - rankSourceStrength(a.sourceStrength);
      if (strength) return strength;
      return String(b.extractedAt || "").localeCompare(String(a.extractedAt || ""));
    })[0] || null;
  }

  return {
    buildFundingEvents,
    filterFundingEventsBySourceSupport,
    mergeFundingEvents
  };
}

function normalizeAiFundingEvent(event = {}, candidate = {}, normalize) {
  const equityInvestors = normalizeInvestorEntities(
    event.equityInvestors || event.investorEntities || event.investors,
    participantOptions(normalize, "equity_investor")
  );
  const debtProviders = normalizeInvestorEntities(
    event.debtProviders,
    participantOptions(normalize, "debt_provider")
  );
  const otherParticipants = normalizeInvestorEntities(
    event.otherParticipants,
    participantOptions(normalize, "other")
  );
  return {
    amount: normalize(event.amount || ""),
    amountScope: normalizeFundingAmountScope(event.amountScope),
    round: cleanFundingRoundLabel(normalize(event.round || "")),
    date: normalize(event.date || ""),
    equityInvestors,
    debtProviders,
    otherParticipants,
    investorEntities: equityInvestors,
    investors: equityInvestors.map((item) => item.name).join(", ") || normalize(event.investors || ""),
    valuation: normalize(event.valuation || ""),
    transactionQualifier: normalize(event.transactionQualifier || ""),
    sourceUrl: String(event.sourceUrl || "").trim(),
    sourceTitle: normalize(event.sourceTitle || ""),
    sourceType: normalize(event.sourceType || ""),
    sourceStrength: normalize(event.sourceStrength || ""),
    confidence: normalize(event.confidence || "medium"),
    updatedAt: candidate.updatedAt || "",
    participantReviewStatus: "unresolved"
  };
}

function participantOptions(normalize, financingRole) {
  return {
    cleanName: normalize,
    cleanRole: normalize,
    financingRole,
    status: "pending"
  };
}

function mergeFundingEvents(previous = [], next = []) {
  const merged = [];
  const seen = new Set();
  const equivalentSeen = new Set();
  const events = [...(Array.isArray(next) ? next : []), ...(Array.isArray(previous) ? previous : [])]
    .map((item) => normalizeFundingEvent(item))
    .filter((item) => !isCumulativeFundingAmount(item));
  const bestCompletenessBySourceAmount = bestFundingCompletenessBySourceAmount(events);
  for (const event of events) {
    const key = [
      normalizeEventDateKey(event.date),
      String(event.round || "").trim().toLowerCase(),
      normalizeFundingAmountKey(event.amount),
      normalizeInvestorKey([
        event.investors,
        participantNames(event.debtProviders),
        participantNames(event.otherParticipants)
      ].join("|")),
      normalizeSourceUrlKey(event.sourceUrl)
    ].join("|");
    const equivalentKey = normalizeEquivalentFundingEventKey(event);
    const sourceAmountKey = normalizeSourceAmountFundingEventKey(event);
    const bestCompleteness = sourceAmountKey ? bestCompletenessBySourceAmount.get(sourceAmountKey) || 0 : 0;
    if (sourceAmountKey && fundingEventCompletenessScore(event) < bestCompleteness) continue;
    if (!key.replace(/\|/g, "") || seen.has(key) || (equivalentKey && equivalentSeen.has(equivalentKey))) continue;
    seen.add(key);
    if (equivalentKey) equivalentSeen.add(equivalentKey);
    merged.push(event);
  }
  return merged.slice(0, 20);
}

function bestFundingCompletenessBySourceAmount(events = []) {
  const best = new Map();
  for (const event of events) {
    const key = normalizeSourceAmountFundingEventKey(event);
    if (!key) continue;
    best.set(key, Math.max(best.get(key) || 0, fundingEventCompletenessScore(event)));
  }
  return best;
}

function fundingEventCompletenessScore(event = {}) {
  return (event.round ? 8 : 0)
    + (event.date ? 4 : 0)
    + (event.investors ? 2 : 0)
    + (participantNames(event.debtProviders) ? 2 : 0)
    + (participantNames(event.otherParticipants) ? 1 : 0)
    + (event.valuation ? 1 : 0);
}

function filterFundingEventsBySourceSupport(events = [], pages = []) {
  if (!Array.isArray(events) || !events.length) return [];
  return events
    .filter((event) => !isCumulativeFundingAmount(event))
    .map((event) => cleanFundingEventBySourceSupport(event, pages))
    .filter(Boolean);
}

function normalizeFundingEvent(item = {}) {
  return {
    ...item,
    round: cleanFundingRoundLabel(item.round)
  };
}

function cleanFundingEventBySourceSupport(event = {}, pages = []) {
  const sourceUrl = normalizeSourceUrlKey(event.sourceUrl);
  if (!sourceUrl) return null;
  const page = (Array.isArray(pages) ? pages : []).find((item) => normalizeSourceUrlKey(item?.url || "") === sourceUrl);
  if (!page) return null;
  const text = String([page.title, page.searchSummary, page.searchSnippet, page.rawText].filter(Boolean).join(" "));
  if (event.amount && !sourceTextSupportsFundingAmount(text, event.amount)) return null;
  if (event.round && !sourceTextSupportsToken(text, event.round)) return null;
  const participants = [
    event.investors,
    participantNames(event.debtProviders),
    participantNames(event.otherParticipants)
  ].filter(Boolean).join(", ");
  if (!event.amount && !event.round && participants && !sourceTextSupportsAnyInvestor(text, participants)) return null;
  const normalizedDate = normalizeFundingDate(event.date);
  const date = normalizedDate.value
    && normalizedDate.precision !== "unknown"
    && hasFundingDateEvidence(normalizedDate.value, [text], { preserveUnknown: false })
    ? normalizedDate.value
    : "";
  return { ...event, date };
}

function sourceTextSupportsFundingAmount(sourceText = "", amount = "") {
  const source = String(sourceText || "");
  const target = normalizeFundingAmountKey(amount);
  if (!target) return false;
  if (source.toLowerCase().includes(String(amount || "").trim().toLowerCase())) return true;
  const matches = source.match(/(?:us)?\$?\s*[0-9][0-9,.]*\s*(?:billion|bn|b|million|mn|m|thousand|k)?\b/gi) || [];
  return matches.some((match) => normalizeFundingAmountKey(match) === target);
}

function sourceTextSupportsToken(sourceText = "", value = "") {
  const token = String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!token) return false;
  return String(sourceText || "").replace(/\s+/g, " ").toLowerCase().includes(token);
}

function sourceTextSupportsAnyInvestor(sourceText = "", investors = "") {
  const source = String(sourceText || "").toLowerCase();
  return String(investors || "")
    .split(/\s*[,;、，]\s*/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2)
    .some((item) => source.includes(item.toLowerCase()));
}

function normalizeEquivalentFundingEventKey(item = {}) {
  const round = String(item.round || "").trim().toLowerCase();
  const amount = normalizeFundingAmountKey(item.amount);
  const sourceUrl = normalizeSourceUrlKey(item.sourceUrl);
  if (!amount) return "";
  if (!round && sourceUrl) return `source-amount|${sourceUrl}|${amount}`;
  if (!round) return "";
  return `${round}|${amount}`;
}

function normalizeSourceAmountFundingEventKey(item = {}) {
  const amount = normalizeFundingAmountKey(item.amount);
  const sourceUrl = normalizeSourceUrlKey(item.sourceUrl);
  if (!amount || !sourceUrl) return "";
  return `source-amount|${sourceUrl}|${amount}`;
}

function normalizeEventDateKey(value = "") {
  const text = String(value || "").trim();
  const match = text.match(/^(20\d{2}-\d{2}-\d{2})/);
  if (match) return match[1];
  return text.toLowerCase();
}

function normalizeFundingAmountKey(value = "") {
  const text = String(value || "").trim().toLowerCase();
  if (!text) return "";
  const money = text.match(/(?:us)?\$?\s*([0-9][0-9,.]*)\s*(billion|bn|b|million|mn|m|thousand|k)?\b/i);
  if (!money) return text.replace(/\s+/g, "");
  const number = Number(money[1].replace(/,/g, ""));
  if (!Number.isFinite(number)) return text.replace(/\s+/g, "");
  const unit = String(money[2] || "").toLowerCase();
  const multiplier = /^(billion|bn|b)$/.test(unit) ? 1_000_000_000
    : /^(million|mn|m)$/.test(unit) ? 1_000_000
      : /^(thousand|k)$/.test(unit) ? 1_000
        : 1;
  return String(Math.round(number * multiplier));
}

function normalizeInvestorKey(value = "") {
  return String(value || "").toLowerCase().replace(/\s*[,;、，]\s*/g, ",").replace(/\s+/g, " ").trim();
}

function participantNames(value) {
  return (Array.isArray(value) ? value : [])
    .map((participant) => participant?.name || participant)
    .filter(Boolean)
    .join(", ");
}

function normalizeSourceUrlKey(value = "") {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

function fieldConfidenceLabel(items = []) {
  if (!items.length) return "low";
  if (items.some((item) => item.confidence === "high" || item.sourceStrength === "strong")) return "high";
  if (items.some((item) => item.confidence === "medium" || item.sourceStrength === "medium")) return "medium";
  return "low";
}

function requireDependency(value, name) {
  if (typeof value !== "function") throw new TypeError(`${name} dependency must be a function`);
  return value;
}

module.exports = {
  createFundingEventBuilder,
  filterFundingEventsBySourceSupport,
  mergeFundingEvents
};
