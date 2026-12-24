"use strict";

const {
  normalizeCompanyLookupName,
  normalizeUsCompanyIdentityName
} = require("../shared/company-name-normalizer.js");
const { buildWeeklyDigest } = require("./weekly-financing-digest-service.js");
const {
  filterFinancingInvestmentThemesForEvents
} = require("../financing-analysis/public.js");

const ISOLATABLE_ISSUE_TYPES = new Set(["entity_confusion", "unknown_funding_company"]);
const FINAL_ISOLATABLE_ISSUE_TYPES = new Set([...ISOLATABLE_ISSUE_TYPES, "funding_fact_conflict"]);

function collectWeeklyFinancingEntityIsolations(events = [], blockingIssues = [], options = {}) {
  const issueTypes = options.includeFundingConflicts ? FINAL_ISOLATABLE_ISSUE_TYPES : ISOLATABLE_ISSUE_TYPES;
  return (Array.isArray(blockingIssues) ? blockingIssues : [])
    .filter((issue) => issueTypes.has(issue?.type))
    .map((issue) => {
      const identity = companyIdentity(issue.companyName);
      const matchedEvents = events.filter((event) => companyIdentity(event.companyName || event.displayName) === identity);
      if (!matchedEvents.length) return null;
      return {
        identity,
        companyName: issue.companyName || matchedEvents[0]?.companyName || matchedEvents[0]?.displayName || "未知主体",
        issueType: issue.type,
        severity: issue.severity || "high",
        reason: issue.message || "主体身份无法安全确认",
        sourceUrls: [...new Set(matchedEvents.flatMap((event) => event.sourceUrls || []).filter(Boolean))]
      };
    })
    .filter((item) => item?.identity)
    .filter((item, index, values) => values.findIndex((candidate) => candidate.identity === item.identity) === index);
}

function isolateWeeklyFinancingDigest(digest = {}, events = [], isolatedEntities = []) {
  const identities = new Set((Array.isArray(isolatedEntities) ? isolatedEntities : []).map((item) => item.identity).filter(Boolean));
  const safeEvents = (Array.isArray(events) ? events : []).filter((event) => (
    !identities.has(companyIdentity(event.companyName || event.displayName))
  ));
  if (safeEvents.length === events.length) return { digest, events: safeEvents, changed: false };
  const generatedAt = new Date(digest.generatedAt || Date.now());
  const rebuilt = buildWeeklyDigest(safeEvents, {
    from: digest.from,
    to: digest.to,
    variant: digest.variant,
    region: digest.region,
    keyCompanies: Array.isArray(digest.keyCompanies) ? Math.max(1, digest.keyCompanies.length) : 10,
    now: Number.isFinite(generatedAt.getTime()) ? generatedAt : new Date()
  });
  return {
    changed: true,
    events: safeEvents,
    digest: {
      ...rebuilt,
      topicClassification: digest.topicClassification ? {
        ...digest.topicClassification,
        reportSelectedCount: safeEvents.length,
        isolatedCount: events.length - safeEvents.length
      } : undefined,
      classificationManifest: digest.classificationManifest || undefined,
      investmentThemes: filterFinancingInvestmentThemesForEvents(digest.investmentThemes, safeEvents),
      entityIsolation: {
        count: isolatedEntities.length,
        entities: isolatedEntities.map(({ identity, sourceUrls, ...item }) => item)
      }
    }
  };
}

function filterIsolatedResearchSources(sources = [], isolatedEntities = []) {
  const blockedUrls = new Set((Array.isArray(isolatedEntities) ? isolatedEntities : []).flatMap((item) => item.sourceUrls || []));
  return (Array.isArray(sources) ? sources : []).filter((source) => {
    const url = typeof source === "string" ? source : source?.url;
    return !blockedUrls.has(url);
  });
}

function reportContainsIsolatedEntity(report = "", isolatedEntities = []) {
  const text = String(report || "").toLocaleLowerCase();
  return (Array.isArray(isolatedEntities) ? isolatedEntities : []).find((item) => {
    const name = String(item.companyName || "").trim().toLocaleLowerCase();
    return name && text.includes(name);
  }) || null;
}

function companyIdentity(value = "") {
  return normalizeUsCompanyIdentityName(value) || normalizeCompanyLookupName(value);
}

module.exports = {
  collectWeeklyFinancingEntityIsolations,
  filterIsolatedResearchSources,
  getWeeklyFinancingCompanyIdentity: companyIdentity,
  isolateWeeklyFinancingDigest,
  reportContainsIsolatedEntity
};
