"use strict";

const {
  buildLookupContext,
  identityKey,
  isDateInWindow,
  isDigestRegion,
  normalizeArray,
  normalizeDateWindow,
  parseDate
} = require("./common-utils.js");
const { normalizeCnFinancingCandidate } = require("./cn-candidate-normalizer.js");
const {
  normalizeEntryBackfillEvent,
  normalizeSuccessfulRadarEntryEvent
} = require("./entry-backfill-normalizer.js");
const {
  backfillRankScore,
  dedupeWeeklyEvents,
  eventRankScore,
  rankWeeklyEvents
} = require("./event-ranker.js");
const {
  isHealthcareFinancingEvent,
  shouldFilterHealthcare
} = require("../financing-analysis/public.js");
const { parseFinancingAmountCny } = require("./currency-parser.js");
const {
  normalizeUsCompanyBackfillEvent,
  normalizeUsCompanyRecord,
  normalizeUsFinancingCandidate
} = require("./us-candidate-normalizer.js");
const { normalizeReportRegion, normalizeWeeklyEventRegion } = require("./weekly-financing-region.js");

function collectWeeklyFinancingEvents(input = {}, options = {}) {
  const window = normalizeDateWindow(options);
  const region = normalizeReportRegion(options.region);
  const minCompanies = Math.max(0, Number(options.minCompanies || options.minEvents || 0) || 0);
  const includeBackfill = shouldIncludeBackfill(options);
  const includePublishedUsCompanyRecords = Boolean(options.includePublishedUsCompanyRecords);
  const includeSuccessfulRadarEntries = options.includeSuccessfulRadarEntries !== false;
  const healthcareVariant = shouldFilterHealthcare(options);
  const healthcareOnly = healthcareVariant && !options.deferTopicClassification;
  const entries = Array.isArray(input.entries) ? input.entries : [];
  const sources = Array.isArray(input.sources) ? input.sources : [];
  const usCompanies = Array.isArray(input.usCompanies) ? input.usCompanies : [];
  const context = buildLookupContext({ entries, sources, usCompanies });
  const events = [];
  const pushEvent = (event) => {
    const normalizedEvent = normalizeWeeklyEventRegion(event);
    if (!normalizedEvent || !isDigestRegion(normalizedEvent.region)) return;
    if (region !== "all" && normalizedEvent.region.toLowerCase() !== region) return;
    if (healthcareOnly && !isHealthcareFinancingEvent(normalizedEvent)) return;
    events.push(normalizedEvent);
  };

  for (const candidate of normalizeArray(input.financingRadar?.candidates)) {
    pushEvent(normalizeCnFinancingCandidate(candidate, context, window));
  }
  if (includeSuccessfulRadarEntries) {
    for (const entry of entries) {
      pushEvent(normalizeSuccessfulRadarEntryEvent(entry, context, window));
    }
  }
  if (healthcareVariant && (region === "all" || region === "cn")) {
    for (const entry of entries) {
      pushEvent(normalizeHealthcareCnEntryEvent(entry, context, window));
    }
  }
  if (region === "all" || region === "overseas") {
    for (const candidate of normalizeArray(input.usCompanyRadar?.candidates)) {
      pushEvent(normalizeUsFinancingCandidate(candidate, context, window));
    }
    for (const entry of entries) {
      if (entry?.companyRegion !== "OVERSEAS") continue;
      pushEvent(normalizeOverseasCompanyEntryEvent(entry, context, window));
    }
    for (const company of includePublishedUsCompanyRecords ? usCompanies : []) {
      pushEvent(normalizeUsCompanyRecord(company, context, window));
    }
  }

  const primaryEvents = rankWeeklyEvents(dedupeWeeklyEvents(events));
  if (!includeBackfill || !minCompanies || (region !== "all" && primaryEvents.length >= minCompanies)) return primaryEvents;
  if (region === "all") {
    const filledEvents = [...primaryEvents];
    for (const targetRegion of ["overseas"]) {
      const currentCount = filledEvents.filter((event) => String(event.region || "").toLowerCase() === targetRegion).length;
      const limit = Math.max(0, minCompanies - currentCount);
      if (!limit) continue;
      const additions = collectRecentIngestedFinancingBackfill({
        entries,
        usCompanies,
        context,
        region: targetRegion,
        existingEvents: filledEvents,
        limit,
        healthcareOnly
      });
      filledEvents.push(...additions);
    }
    return rankWeeklyEvents(dedupeWeeklyEvents(filledEvents));
  }
  if (primaryEvents.length >= minCompanies) return primaryEvents;
  return [
    ...primaryEvents,
    ...collectRecentIngestedFinancingBackfill({
      entries,
      usCompanies,
      context,
      region,
      existingEvents: primaryEvents,
      limit: minCompanies - primaryEvents.length,
      healthcareOnly
    })
  ];
}

function normalizeOverseasCompanyEntryEvent(entry = {}, context = {}, window = {}) {
  const event = normalizeEntryBackfillEvent(entry, context, new Set(), identityKey, {
    targetRegion: "OVERSEAS"
  });
  if (!event) return null;
  const date = parseDate(event.financingDate || event.ingestedAt || event.createdAt || event.updatedAt);
  if (!isDateInWindow(date, window)) return null;
  return {
    ...event,
    id: `weekly_event_overseas_entry_${identityKey(event.entryId || event.companyName)}`,
    sourceRegion: "OVERSEAS",
    isBackfill: false,
    backfillReason: ""
  };
}

function normalizeHealthcareCnEntryEvent(entry = {}, context = {}, window = {}) {
  const event = normalizeEntryBackfillEvent(entry, context, new Set(), identityKey, { targetRegion: "CN" });
  if (!event) return null;
  const date = parseDate(event.financingDate || event.ingestedAt || event.createdAt || event.updatedAt);
  if (!isDateInWindow(date, window)) return null;
  return {
    ...event,
    id: `weekly_event_healthcare_cn_${identityKey(event.entryId || event.companyName)}`,
    isBackfill: false,
    backfillReason: ""
  };
}

function shouldIncludeBackfill(options = {}) {
  if (options.includeBackfill !== undefined) return Boolean(options.includeBackfill);
  return Boolean(options.includeManualBackfill);
}

function collectRecentIngestedFinancingBackfill({
  usCompanies = [],
  region = "all",
  existingEvents = [],
  limit = 0,
  healthcareOnly = false
} = {}) {
  if (!limit) return [];
  const existingKeys = new Set(existingEvents.map((event) => identityKey(event.companyName || event.displayName)).filter(Boolean));
  const candidates = [];
  if (region === "all" || region === "overseas") {
    for (const company of usCompanies) {
      const event = normalizeUsCompanyBackfillEvent(company, existingKeys, identityKey);
      if (healthcareOnly && !isHealthcareFinancingEvent(event)) continue;
      if (event) candidates.push(event);
    }
  }
  return dedupeWeeklyEvents(candidates)
    .sort((a, b) => backfillRankScore(b) - backfillRankScore(a) || String(a.displayName).localeCompare(String(b.displayName)))
    .slice(0, limit);
}

module.exports = {
  collectWeeklyFinancingEvents,
  collectRecentIngestedFinancingBackfill,
  normalizeCnFinancingCandidate,
  normalizeUsFinancingCandidate,
  normalizeUsCompanyRecord,
  normalizeOverseasCompanyEntryEvent,
  normalizeEntryBackfillEvent,
  dedupeWeeklyEvents,
  rankWeeklyEvents,
  eventRankScore,
  normalizeDateWindow,
  identityKey,
  parseFinancingAmountCny
};
