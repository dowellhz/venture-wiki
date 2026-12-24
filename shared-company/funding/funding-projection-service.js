"use strict";

const crypto = require("node:crypto");
const {
  CURRENT_FINANCING_SECTION,
  FINANCING_HISTORY_SECTION
} = require("../company-financing-constants.js");
const {
  compareFundingDates,
  normalizeFundingDate
} = require("./funding-date-normalizer.js");
const {
  formatFundingEvent
} = require("./funding-event-renderer.js");
const {
  compareFundingRoundsByProgression
} = require("./funding-round-normalizer.js");

const FUNDING_PROJECTION_SCHEMA_VERSION = 3;

function createFundingProjectionService({
  schemaVersion = FUNDING_PROJECTION_SCHEMA_VERSION,
  kind = "company_funding_projection",
  now = () => new Date().toISOString()
} = {}) {
  function project(events = []) {
    const normalizedEvents = (Array.isArray(events) ? events : [])
      .map(toProjectionEvent)
      .filter(hasProjectionFacts)
      .sort(compareCurrentFundingEvents);
    const sourceHash = stableHash(stableJson(normalizedEvents));
    const sourceRevision = `funding:${schemaVersion}:${sourceHash}`;
    const history = buildSectionProjection(
      normalizedEvents.slice().sort(compareFundingHistoryEvents),
      FINANCING_HISTORY_SECTION
    );
    const current = buildSectionProjection(normalizedEvents, CURRENT_FINANCING_SECTION);
    return {
      kind,
      schemaVersion,
      sourceHash,
      sourceRevision,
      generatedAt: now(),
      sections: {
        [CURRENT_FINANCING_SECTION]: current.markdown,
        [FINANCING_HISTORY_SECTION]: history.markdown
      },
      formattedSections: {
        [CURRENT_FINANCING_SECTION]: current.formatted,
        [FINANCING_HISTORY_SECTION]: history.formatted
      }
    };
  }
  return { project };
}

function buildSectionProjection(events, section) {
  const renderable = events.filter((event) => (
    ["financing_round", "ipo", "listing"].includes(event.type)
      && [
        event.date,
        event.round,
        event.amount,
        event.equityInvestors,
        event.debtProviders,
        event.otherParticipants,
        event.valuation,
        event.useOfFunds,
        event.transactionQualifier
      ].some(Boolean)
  ));
  const rounds = section === CURRENT_FINANCING_SECTION ? renderable.slice(-1) : renderable;
  const formatted = rounds.length ? { kind: "financingData", section, rounds } : null;
  return {
    formatted,
    markdown: formatted
      ? rounds.map(formatFundingEvent).filter(Boolean).join("\n")
      : ""
  };
}

function toProjectionEvent(event = {}) {
  const equityInvestorEntities = projectParticipantEntities(
    event,
    "equityInvestors",
    "equity_investor"
  );
  const debtProviderEntities = projectParticipantEntities(
    event,
    "debtProviders",
    "debt_provider"
  );
  const otherParticipantEntities = projectParticipantEntities(
    event,
    "otherParticipants",
    "other"
  );
  return {
    type: event.type || "financing_round",
    date: projectField(event, "date"),
    datePrecision: projectField(event, "date") ? event.datePrecision || "" : "",
    dateQualifier: projectField(event, "date") ? event.dateQualifier || "" : "",
    round: projectField(event, "round"),
    amount: projectField(event, "amount"),
    amountCurrency: event.amountCurrency || "",
    amountCurrencyStatus: event.amountCurrencyStatus || "",
    amountNormalizedValue: event.amountNormalizedValue || "",
    equityInvestors: participantNames(equityInvestorEntities),
    equityInvestorEntities,
    debtProviders: participantNames(debtProviderEntities),
    debtProviderEntities,
    otherParticipants: participantNames(otherParticipantEntities),
    otherParticipantEntities,
    investors: participantNames(equityInvestorEntities),
    investorEntities: equityInvestorEntities,
    valuation: projectField(event, "valuation"),
    useOfFunds: projectField(event, "useOfFunds"),
    transactionQualifier: projectField(event, "transactionQualifier"),
    sourceRefs: Array.isArray(event.sourceRefs) ? event.sourceRefs : []
  };
}

function projectField(event = {}, fieldKey) {
  const evidence = event.fieldEvidence?.[fieldKey];
  if (evidence && evidence.projectionEligible === false) return "";
  return event[fieldKey] || "";
}

function projectParticipantEntities(event = {}, fieldKey, financingRole) {
  const evidence = event.fieldEvidence?.[fieldKey];
  if (evidence && evidence.projectionEligible === false) return [];
  const value = event[fieldKey]
    || (fieldKey === "equityInvestors" ? event.investors : []);
  return (Array.isArray(value) ? value : [])
    .map((participant) => typeof participant === "object" ? {
      id: participant.id || "",
      name: participant.name || "",
      normalizedName: participant.normalizedName || "",
      entityType: participant.entityType || "unknown",
      role: participant.role || "",
      financingRole: participant.financingRole || financingRole,
      confidence: participant.confidence ?? null,
      evidenceText: participant.evidenceText || "",
      sourceRefs: Array.isArray(participant.sourceRefs) ? participant.sourceRefs : []
    } : {
      id: "",
      name: participant,
      normalizedName: "",
      entityType: "unknown",
      role: "",
      financingRole,
      confidence: null,
      evidenceText: "",
      sourceRefs: []
    })
    .filter((participant) => participant.name);
}

function participantNames(participants = []) {
  return participants.map((participant) => participant.name).filter(Boolean).join("、");
}

function compareProjectionEvents(left, right) {
  const date = compareFundingDates(left.date, right.date);
  if (date) return date;
  return compareFundingRoundsByProgression(left.round, right.round)
    || String(left.round || "").localeCompare(String(right.round || ""));
}

function compareCurrentFundingEvents(left, right) {
  const leftDate = normalizeFundingDate(left.date).sortKey;
  const rightDate = normalizeFundingDate(right.date).sortKey;
  if (leftDate && rightDate) return leftDate.localeCompare(rightDate);
  const round = compareFundingRoundsByProgression(left.round, right.round);
  if (round) return round;
  if (leftDate) return 1;
  if (rightDate) return -1;
  return compareProjectionEvents(left, right);
}

function compareFundingHistoryEvents(left, right) {
  return compareFundingRoundsByProgression(left.round, right.round)
    || compareProjectionEvents(left, right);
}

function hasProjectionFacts(event = {}) {
  return [
    event.date,
    event.round,
    event.amount,
    event.equityInvestors,
    event.debtProviders,
    event.otherParticipants,
    event.valuation,
    event.useOfFunds,
    event.transactionQualifier
  ].some(Boolean);
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function stableHash(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

module.exports = {
  FUNDING_PROJECTION_SCHEMA_VERSION,
  compareCurrentFundingEvents,
  createFundingProjectionService
};
