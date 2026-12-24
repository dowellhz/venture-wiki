"use strict";

const {
  CURRENT_FINANCING_SECTION,
  FINANCING_HISTORY_SECTION
} = require("../shared-company/company-financing-constants.js");
const {
  financingDataToMarkdownText,
  getFinancingSectionData
} = require("../shared-company/company-financing-data-service.js");
const {
  createCompanyFundingService
} = require("../shared-company/funding/company-funding-service.js");
const {
  buildFundingEventKey,
  fundingEventsEquivalent
} = require("../shared-company/funding/funding-claim-model.js");

const companyFundingService = createCompanyFundingService({
  entityType: "公司",
  projectionKind: "company_funding_projection"
});

function applyCompanyFundingFacts(record = {}, {
  generatedAt = "",
  authoritativeEventsOnly = false
} = {}) {
  if (record?.type && record.type !== "公司") return { ...record };
  const fundingEvents = authoritativeEventsOnly
    ? (Array.isArray(record.fundingEvents) ? record.fundingEvents : [])
    : collectCompanyFundingEvents(record);
  const prepared = fundingEvents.length ? { ...record, fundingEvents } : record;
  let funded = companyFundingService.apply(prepared, {
    preserveLegacyIfEmpty: !authoritativeEventsOnly,
    importCompanyIntro: !authoritativeEventsOnly
  });
  funded = projectCompanyFundingTables(funded);
  if (
    generatedAt
    && funded.fundingProjection
    && record.fundingProjection?.sourceRevision !== funded.fundingProjection.sourceRevision
  ) {
    funded = {
      ...funded,
      fundingProjection: {
        ...funded.fundingProjection,
        generatedAt
      }
    };
  }
  const canonicalRounds = funded.fundingProjection?.formattedSections?.[FINANCING_HISTORY_SECTION]?.rounds;
  const financing = funded.companyIntroData?.financing;
  const sourceRevision = funded.fundingProjection?.sourceRevision;
  if (!sourceRevision || (!financing && (!Array.isArray(canonicalRounds) || !canonicalRounds.length))) {
    return funded;
  }
  return {
    ...funded,
    companyIntroData: {
      ...(funded.companyIntroData || {}),
      financing: {
        ...(financing || {}),
        ...(Array.isArray(canonicalRounds) && canonicalRounds.length
          ? { rounds: canonicalRounds }
          : {}),
        sourceRevision
      }
    }
  };
}

function projectCompanyFundingTables(record = {}) {
  const sections = { ...(record.sections || {}) };
  let changed = false;
  for (const section of [CURRENT_FINANCING_SECTION, FINANCING_HISTORY_SECTION]) {
    const text = financingDataToMarkdownText(record.fundingProjection?.formattedSections?.[section], { section });
    if (!text || text === sections[section]) continue;
    sections[section] = text;
    changed = true;
  }
  return changed ? { ...record, sections } : record;
}

function resetCompanyFundingProjectionState(record = {}) {
  const financing = record.companyIntroData?.financing;
  const nextFinancing = financing ? { ...financing } : null;
  if (nextFinancing) delete nextFinancing.sourceRevision;
  return {
    ...record,
    fundingEvents: [],
    fundingClaims: [],
    canonicalFundingEvents: [],
    fundingProjection: null,
    fundingFactsVersion: 0,
    fundingMigrationStatus: "",
    ...(nextFinancing ? {
      companyIntroData: {
        ...(record.companyIntroData || {}),
        financing: nextFinancing
      }
    } : {})
  };
}

function collectCompanyFundingEvents(record = {}) {
  const existing = Array.isArray(record.fundingEvents) ? record.fundingEvents : [];
  const history = getFinancingSectionData(record, FINANCING_HISTORY_SECTION);
  const current = getFinancingSectionData(record, CURRENT_FINANCING_SECTION);
  const evidence = findFundingEvidence(record.fieldEvidence);
  const sourceRefs = evidence.flatMap((item) => (
    Array.isArray(item.sources) ? item.sources : []
  )).filter((source) => !isCurrentSnapshotSourceRef(source));
  const reviewStatus = evidence.some((item) => ["verified", "single", "accepted"].includes(item.status))
    && sourceRefs.length
    ? "resolved"
    : "unresolved";
  const projectedEvents = [
    ...(history?.rounds || []),
    ...(current?.rounds || [])
  ];
  const eventCount = existing.length + projectedEvents.length;
  const decoratedExisting = existing.map((event) => {
    const independentRefs = (Array.isArray(event.sourceRefs) ? event.sourceRefs : [])
      .filter((source) => !isCurrentSnapshotSourceRef(source));
    const effectiveRefs = independentRefs.length
      ? independentRefs
      : eventCount === 1
        ? sourceRefs
        : [];
    return {
      ...event,
      reviewStatus: reviewStatus === "resolved"
        || (event.reviewStatus === "resolved" && effectiveRefs.length)
        ? "resolved"
        : "unresolved",
      sourceRefs: effectiveRefs
    };
  });
  const projected = projectedEvents.map((event) => {
    const independentRefs = (Array.isArray(event.sourceRefs) ? event.sourceRefs : [])
      .filter((source) => !isCurrentSnapshotSourceRef(source));
    const effectiveRefs = independentRefs.length
      ? independentRefs
      : eventCount === 1
        ? sourceRefs
        : [];
    return {
      ...event,
      type: event.type || "financing_round",
      reviewStatus: reviewStatus === "resolved" && effectiveRefs.length ? "resolved" : "unresolved",
      sourceRefs: effectiveRefs
    };
  });
  return dedupeFundingEvents([...decoratedExisting, ...projected], record.id || "");
}

function isCurrentSnapshotSourceRef(source = {}) {
  return source.sourceTrust === "current_snapshot"
    || /^src_current_/i.test(String(source.sourceId || source.id || ""))
    || /当前正文快照|current snapshot/i.test(String(source.sourceTitle || source.title || ""));
}

function findFundingEvidence(fieldEvidence = []) {
  const labels = new Set(["本轮融资", "融资历史", "融资与股东"]);
  return (Array.isArray(fieldEvidence) ? fieldEvidence : []).filter((item) => (
    labels.has(String(item?.fieldLabel || item?.label || "").trim())
      || labels.has(String(item?.fieldKey || item?.field || "").replace(/^sections\./, "").trim())
  ));
}

function dedupeFundingEvents(events = [], companyId = "") {
  const byKey = new Map();
  for (const [index, event] of events.entries()) {
    if (!event || typeof event !== "object") continue;
    if (![
      event.date,
      event.fundingDate,
      event.round,
      event.stage,
      event.amount,
      event.fundingAmount,
      event.equityInvestors,
      event.debtProviders,
      event.otherParticipants,
      event.investors,
      event.valuation
    ]
      .some((value) => Array.isArray(value) ? value.length : String(value || "").trim())) continue;
    if (Array.from(byKey.values()).some((existing) => fundingEventsEquivalent(existing, event))) {
      continue;
    }
    const key = buildFundingEventKey(event, index, companyId);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, event);
  }
  return Array.from(byKey.values());
}

module.exports = {
  applyCompanyFundingFacts,
  collectCompanyFundingEvents,
  findFundingEvidence,
  isCurrentSnapshotSourceRef,
  projectCompanyFundingTables,
  resetCompanyFundingProjectionState
};
