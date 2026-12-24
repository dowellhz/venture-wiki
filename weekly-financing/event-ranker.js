"use strict";

const { dedupeStrings, identityKey, normalizeUrlForIdentity, parseDate } = require("./common-utils.js");
const { parseFinancingAmountCny } = require("./currency-parser.js");
const { finalizeEvent } = require("./event-normalizer.js");

const IMPORTANT_INDUSTRY_PATTERNS = [
  /人工智能|AI|agent|llm|大模型|machine learning|infrastructure/i,
  /机器人|具身|robot/i,
  /半导体|芯片|semiconductor|chip/i,
  /生物|医药|医疗|health|bio|pharma/i,
  /新能源|储能|能源|battery|energy/i,
  /先进制造|制造|材料|manufacturing|material/i,
  /国防|航空|航天|defense|space/i
];

function dedupeWeeklyEvents(events = []) {
  const byKey = new Map();
  const canonicalKeys = [];
  for (const event of events.filter(Boolean)) {
    const keys = eventDedupeKeys(event);
    const existingKey = keys.find((key) => byKey.has(key))
      || canonicalKeys.find((key) => isLikelySameTransaction(byKey.get(key), event));
    if (!existingKey) {
      canonicalKeys.push(keys[0]);
      for (const key of keys) byKey.set(key, event);
      continue;
    }
    const existing = byKey.get(existingKey);
    const merged = mergeEvents(existing, event);
    for (const key of dedupeStrings([
      ...eventDedupeKeys(existing),
      ...keys,
      ...eventDedupeKeys(merged)
    ])) byKey.set(key, merged);
  }
  const unique = [];
  const seen = new Set();
  for (const key of canonicalKeys) {
    const event = byKey.get(key);
    const id = event?.id || key;
    if (!event || seen.has(id)) continue;
    unique.push(event);
    seen.add(id);
  }
  return unique;
}

function rankWeeklyEvents(events = []) {
  return [...events].sort((a, b) => eventRankScore(b) - eventRankScore(a) || String(a.displayName).localeCompare(String(b.displayName)));
}

function eventRankScore(event = {}) {
  let score = 0;
  if (event.status === "published") score += 20;
  if (event.evidenceLevel === "strong") score += 18;
  if (event.evidenceLevel === "medium") score += 10;
  if (event.sourceUrls?.length) score += Math.min(10, event.sourceUrls.length * 2);
  if (event.summary) score += 8;
  if (event.financingAmount && !/未披露|unknown|undisclosed/i.test(event.financingAmount)) score += 8;
  score += financingAmountRankScore(event.financingAmount);
  if (event.financingRound) score += 4;
  if (event.investors?.length) score += Math.min(12, event.investors.length * 3);
  if (IMPORTANT_INDUSTRY_PATTERNS.some((pattern) => pattern.test(`${event.industry} ${event.tags?.join(" ")} ${event.summary}`))) score += 16;
  if (Number.isFinite(event.qualityScore)) score += Math.max(0, Math.min(10, event.qualityScore / 10));
  if (event.isBackfill) score -= 25;
  return score;
}

function financingAmountRankScore(amount = "") {
  const cny = parseFinancingAmountCny(amount);
  if (!cny) return 0;
  if (cny >= 10_000_000_000) return 50;
  if (cny >= 1_000_000_000) return 40;
  if (cny >= 100_000_000) return 30;
  if (cny >= 10_000_000) return 20;
  return 10;
}

function backfillRankScore(event = {}) {
  const ingested = Date.parse(event.createdAt || event.updatedAt || event.financingDate || "");
  const recencyScore = Number.isFinite(ingested) ? ingested / (24 * 60 * 60 * 1000) : 0;
  return recencyScore + Math.min(30, Number(event.financingSignalCount || 0) * 3) + eventRankScore(event);
}

function eventDedupeKeys(event = {}) {
  const keys = [];
  if (event.entryId) keys.push(`entry:${event.region}:${event.entryId}`);
  for (const url of event.sourceUrls || []) keys.push(`url:${normalizeUrlForIdentity(url)}`);
  const name = identityKey(event.companyName);
  if (name) keys.push(`name:${event.region}:${name}:${event.financingDate || ""}:${identityKey(event.financingRound || "")}`);
  return keys.length ? keys : [`id:${event.id}`];
}

function isLikelySameTransaction(a = {}, b = {}) {
  if (String(a.region || "") !== String(b.region || "")) return false;
  if (!identityKey(a.companyName) || identityKey(a.companyName) !== identityKey(b.companyName)) return false;
  if (!identityKey(a.financingRound) || identityKey(a.financingRound) !== identityKey(b.financingRound)) return false;
  const amountA = Math.round(parseFinancingAmountCny(a.financingAmount));
  const amountB = Math.round(parseFinancingAmountCny(b.financingAmount));
  if (!amountA || amountA !== amountB) return false;
  const dateA = parseDate(a.financingDate);
  const dateB = parseDate(b.financingDate);
  if (!dateA || !dateB) return false;
  return Math.abs(dateA.getTime() - dateB.getTime()) <= 7 * 24 * 60 * 60 * 1000;
}

function mergeEvents(a = {}, b = {}) {
  const useB = eventRankScore(b) > eventRankScore(a);
  const selected = useB ? { ...b } : { ...a };
  const other = useB ? a : b;
  return finalizeEvent({
    ...other,
    ...selected,
    aliases: dedupeStrings([...(a.aliases || []), ...(b.aliases || [])]),
    tags: dedupeStrings([...(a.tags || []), ...(b.tags || [])]),
    investors: dedupeStrings([...(a.investors || []), ...(b.investors || [])]),
    sourceUrls: dedupeStrings([...(a.sourceUrls || []), ...(b.sourceUrls || [])]),
    sourceTitles: dedupeStrings([...(a.sourceTitles || []), ...(b.sourceTitles || [])]),
    summary: selected.summary || other.summary,
    business: selected.business || other.business,
    whyItMatters: selected.whyItMatters || other.whyItMatters,
    financingValuation: selected.financingValuation || selected.valuation || other.financingValuation || other.valuation || "",
    entryId: selected.entryId || other.entryId,
    companyRefType: selected.companyRefType || other.companyRefType || "",
    companyRefId: selected.companyRefId || other.companyRefId || "",
    radarCandidateId: selected.radarCandidateId || other.radarCandidateId,
    isBackfill: Boolean(selected.isBackfill && other.isBackfill),
    backfillReason: selected.backfillReason || other.backfillReason || "",
    financingSignalCount: Math.max(Number(selected.financingSignalCount || 0), Number(other.financingSignalCount || 0)),
    ingestedAt: selected.ingestedAt || other.ingestedAt || ""
  });
}

module.exports = {
  backfillRankScore,
  dedupeWeeklyEvents,
  eventRankScore,
  rankWeeklyEvents
};
