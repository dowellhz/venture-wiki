"use strict";

const crypto = require("node:crypto");
const {
  normalizeClaim,
  normalizeSourceRef
} = require("../../shared/fact-claim-model.js");
const {
  cleanFundingValue,
  normalizeFundingAmount
} = require("./funding-amount-normalizer.js");
const {
  normalizeFundingDate
} = require("./funding-date-normalizer.js");
const {
  normalizeInvestorEntities: normalizeFundingInvestorEntities,
  normalizeInvestorName
} = require("./investor-entity-normalizer.js");
const {
  normalizeFundingRoundForDisplay
} = require("./funding-round-normalizer.js");
const { isCumulativeFundingAmount } = require("./funding-amount-scope.js");

const FUNDING_PARTICIPANT_FIELDS = [
  "equityInvestors",
  "debtProviders",
  "otherParticipants"
];
const FUNDING_FIELDS = [
  "date",
  "round",
  "amount",
  ...FUNDING_PARTICIPANT_FIELDS,
  "investors",
  "valuation",
  "useOfFunds",
  "transactionQualifier"
];

function fundingClaimsFromEvents(company = {}, options = {}) {
  const companyId = cleanText(company.id || company.usCompanyId);
  return fundingEventsFromCompany(company)
    .flatMap((event, index) => claimsFromEvent(event, {
      companyId,
      entityType: options.entityType || company.type || "公司",
      index,
      status: event.reviewStatus === "unresolved" ? "pending" : "accepted",
      confidence: event.reviewStatus === "unresolved" ? 0.45 : null,
      fieldStatuses: buildFundingFieldStatuses(event)
    }))
    .filter(Boolean);
}

function fundingClaimsFromCompanyIntro(company = {}, options = {}) {
  if (company.companyIntroData?.financing?.sourceRevision
    && company.companyIntroData.financing.sourceRevision === company.fundingProjection?.sourceRevision) {
    return [];
  }
  const companyId = cleanText(company.id || company.usCompanyId);
  const structuredEvents = Array.isArray(company.fundingEvents) ? company.fundingEvents : [];
  const rounds = Array.isArray(company.companyIntroData?.financing?.rounds)
    ? company.companyIntroData.financing.rounds
    : [];
  return rounds.flatMap((event, index) => {
    const match = findEquivalentFundingEvent(event, structuredEvents);
    return claimsFromEvent(event, {
      companyId,
      entityType: options.entityType || company.type || "公司",
      index,
      eventKeyOverride: match ? buildFundingEventKey(match, structuredEvents.indexOf(match), companyId) : "",
      sourceOrigin: "structured_profile_financing",
      status: event.reviewStatus === "resolved" ? "accepted" : "pending",
      confidence: event.reviewStatus === "resolved" ? 0.7 : 0.55
    });
  });
}

function fundingEventsFromCompany(company = {}) {
  if (Array.isArray(company.fundingEvents) && company.fundingEvents.length) return company.fundingEvents;
  const fallback = {
    date: company.fundingDate || "",
    round: company.fundingRound || "",
    amount: company.fundingAmount || "",
    equityInvestors: company.equityInvestors || "",
    debtProviders: company.debtProviders || "",
    otherParticipants: company.otherParticipants || "",
    investors: company.investors || "",
    valuation: company.valuation || "",
    useOfFunds: company.useOfFunds || "",
    transactionQualifier: company.transactionQualifier || "",
    amountScope: company.fundingAmountScope || "",
    sourceUrl: company.sourceUrl || "",
    sourceTitle: company.sourceTitle || "",
    sourceType: company.sourceType || "",
    sourceStrength: company.sourceStrength || "",
    confidence: company.confidence || "medium"
  };
  return FUNDING_FIELDS.some((field) => !isEmptyFundingValue(fallback[field])) ? [fallback] : [];
}

function claimsFromEvent(event = {}, {
  companyId = "",
  entityType = "公司",
  index = 0,
  eventKeyOverride = "",
  sourceOrigin = "structured_funding_event",
  status = "accepted",
  confidence = null,
  fieldStatuses = {}
} = {}) {
  if (isMalformedFundingEvent(event) || isCumulativeFundingAmount(event)) return [];
  const eventKey = eventKeyOverride || buildFundingEventKey(event, index, companyId);
  const normalizedDate = normalizeFundingDateValue(event.date || event.fundingDate || "");
  const amountMetadata = normalizeFundingAmount(event.amount || event.fundingAmount || "");
  return FUNDING_FIELDS.flatMap((fieldKey) => {
    const rawValue = fundingFieldValue(event, fieldKey);
    const value = normalizeFundingField(fieldKey, rawValue);
    if (isEmptyFundingValue(value)) return [];
    const fieldStatus = fieldStatuses[fieldKey] || status;
    const sourceRefs = buildFieldSourceRefs(event, fieldKey);
    return [normalizeClaim({
      id: `funding_claim_${stableHash(JSON.stringify([companyId, eventKey, fieldKey, value, sourceOrigin]))}`,
      entityId: companyId,
      entityType,
      claimType: "funding_event_field",
      fieldKey,
      label: fieldKey,
      value,
      status: fieldStatus,
      confidence: fieldStatus === "pending"
        ? 0.45
        : confidence == null
          ? normalizeEventConfidence(event.confidence)
          : confidence,
      sourceRefs,
      metadata: {
        fundingEventKey: eventKey,
        sourceOrigin,
        eventIndex: index,
        eventType: event.type || event.eventType || "financing_round",
        ...(fieldKey === "date" ? {
          datePrecision: normalizedDate.precision,
          dateQualifier: normalizedDate.qualifier,
          dateSortKey: normalizedDate.sortKey
        } : {}),
        ...(fieldKey === "amount" ? {
          amountCurrency: amountMetadata.currency,
          amountCurrencyStatus: amountMetadata.currencyStatus,
          amountNormalizedValue: amountMetadata.normalizedValue
        } : {})
      }
    })];
  });
}

function buildFundingEventKey(event = {}, index = 0, companyId = "") {
  const explicit = cleanText(event.eventId || event.id);
  if (explicit) return `funding_event_${stableHash(`${companyId}|${explicit}`)}`;
  const date = normalizeFundingIdentityDate(event.date || event.fundingDate || "");
  const round = normalizeFundingIdentityRound(event.round || event.stage || "");
  const amount = normalizeFundingIdentityAmount(event.amount || event.fundingAmount || "");
  const investors = normalizeFundingIdentityInvestors(
    event.equityInvestors || event.investorEntities || event.investors || ""
  );
  const qualifier = cleanFundingValue(event.transactionQualifier).toLowerCase();
  const meaningful = round && amount
    ? [round, amount, qualifier]
    : round && investors
      ? [round, investors, qualifier]
      : date && round
        ? [date, round, qualifier]
        : date && amount
          ? [date, amount]
          : [date, round, amount, cleanText(event.sourceUrl), String(index)];
  return `funding_event_${stableHash(JSON.stringify([companyId, ...meaningful]))}`;
}

function findEquivalentFundingEvent(event, candidates = []) {
  const identity = fundingEventIdentity(event);
  let best = { event: null, score: 0 };
  for (const candidate of candidates) {
    const other = fundingEventIdentity(candidate);
    const score = (identity.date && identity.date === other.date ? 2 : 0)
      + (identity.round && identity.round === other.round ? 3 : 0)
      + (identity.amount && identity.amount === other.amount ? 2 : 0);
    if (score > best.score) best = { event: candidate, score };
  }
  return best.score >= 2 ? best.event : null;
}

function fundingEventIdentity(event = {}) {
  return {
    date: normalizeFundingIdentityDate(event.date || event.fundingDate || ""),
    round: normalizeFundingIdentityRound(event.round || event.stage || ""),
    amount: normalizeFundingIdentityAmount(event.amount || event.fundingAmount || ""),
    transactionQualifier: cleanFundingValue(event.transactionQualifier).toLowerCase()
  };
}

function fundingEventsEquivalent(left = {}, right = {}) {
  const leftIdentity = fundingEventIdentity(left);
  const rightIdentity = fundingEventIdentity(right);
  const comparableFields = Object.keys(leftIdentity).filter((field) => (
    leftIdentity[field] && rightIdentity[field]
  ));
  if (!comparableFields.length) return false;
  return comparableFields.every((field) => leftIdentity[field] === rightIdentity[field]);
}

function normalizeFundingIdentityRound(value = "") {
  const base = String(value || "").replace(/\s*[（(][^）)]*[）)]\s*$/, "").trim();
  return normalizeFundingRoundForDisplay(base).toLowerCase();
}

function normalizeFundingIdentityDate(value = "") {
  return normalizeFundingDateValue(value).value;
}

function normalizeFundingIdentityAmount(value = "") {
  const amount = normalizeFundingAmount(value);
  return amount.normalizedValue || amount.raw.toLowerCase().replace(/[\s,，]/g, "");
}

function normalizeFundingIdentityInvestors(value) {
  return normalizeInvestorEntities(value)
    .map((investor) => investor.normalizedName)
    .filter(Boolean)
    .sort()
    .join("|");
}

function normalizeInvestorEntities(value) {
  return normalizeFundingInvestorEntities(value, {
    cleanName: cleanFundingValue,
    cleanRole: cleanFundingValue
  });
}

function normalizeFundingField(fieldKey, value) {
  if (fieldKey === "date") return cleanFundingValue(normalizeFundingDateValue(value).value);
  if (fieldKey === "round") return cleanFundingValue(normalizeFundingRoundForDisplay(value));
  if (fieldKey === "investors") return normalizeInvestorEntities(value);
  if (FUNDING_PARTICIPANT_FIELDS.includes(fieldKey)) {
    return normalizeFundingInvestorEntities(value, {
      cleanName: cleanFundingValue,
      cleanRole: cleanFundingValue,
      financingRole: participantRoleForField(fieldKey)
    });
  }
  return cleanFundingValue(value);
}

function fundingFieldValue(event, fieldKey) {
  if (fieldKey === "investors") {
    if (FUNDING_PARTICIPANT_FIELDS.some((key) => !isEmptyFundingValue(event[key]))) return "";
    return Array.isArray(event.investorEntities) && event.investorEntities.length
      ? event.investorEntities
      : event.investors || "";
  }
  if (FUNDING_PARTICIPANT_FIELDS.includes(fieldKey)) {
    return event[fieldKey] || participantsForRole(event.participants, participantRoleForField(fieldKey));
  }
  return event[fieldKey] || event[fieldAlias(fieldKey)] || "";
}

function participantsForRole(participants, financingRole) {
  return (Array.isArray(participants) ? participants : [])
    .filter((participant) => participant?.financingRole === financingRole);
}

function participantRoleForField(fieldKey) {
  if (fieldKey === "equityInvestors") return "equity_investor";
  if (fieldKey === "debtProviders") return "debt_provider";
  return "other";
}

function buildFundingFieldStatuses(event = {}) {
  const statuses = { ...(event.fieldReviewStatuses || {}) };
  const unresolved = ["unresolved", "pending"].includes(
    cleanText(event.participantReviewStatus).toLowerCase()
  );
  if (unresolved) {
    Object.assign(statuses, Object.fromEntries(
      FUNDING_PARTICIPANT_FIELDS.map((field) => [field, "pending"])
    ));
  }
  if (event.investorReviewStatus === "unresolved") statuses.investors = "pending";
  return statuses;
}

function normalizeFundingDateValue(value) {
  const direct = normalizeFundingDate(value);
  if (direct.precision !== "unknown") return direct;
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp)
    ? normalizeFundingDate(new Date(timestamp).toISOString().slice(0, 10))
    : direct;
}

function buildEventSourceRefs(event = {}) {
  const refs = Array.isArray(event.sourceRefs) ? [...event.sourceRefs] : [];
  if (event.sourceUrl || event.sourceTitle) {
    refs.push({
      url: event.sourceUrl,
      title: event.sourceTitle,
      sourceType: event.sourceType,
      sourceTrust: event.sourceStrength
    });
  }
  return refs.map((ref) => normalizeSourceRef({
    ...ref,
    title: ref?.title || ref?.sourceTitle,
    url: ref?.url || ref?.sourcePath
  }));
}

function buildFieldSourceRefs(event = {}, fieldKey = "") {
  const evidence = event.fieldEvidence?.[fieldKey] || {};
  const explicit = [
    ...(Array.isArray(evidence.sourceRefs) ? evidence.sourceRefs : []),
    ...(Array.isArray(evidence.sources) ? evidence.sources : [])
  ];
  const participantRefs = FUNDING_PARTICIPANT_FIELDS.includes(fieldKey) || fieldKey === "investors"
    ? normalizeParticipantRefs(fundingFieldValue(event, fieldKey))
    : [];
  const refs = [...explicit, ...participantRefs];
  return dedupeNormalizedSourceRefs(refs.length ? refs : buildEventSourceRefs(event));
}

function normalizeParticipantRefs(value) {
  return (Array.isArray(value) ? value : [])
    .flatMap((participant) => Array.isArray(participant?.sourceRefs) ? participant.sourceRefs : []);
}

function dedupeNormalizedSourceRefs(refs = []) {
  const seen = new Set();
  return refs.map((ref) => normalizeSourceRef({
    ...ref,
    title: ref?.title || ref?.sourceTitle,
    url: ref?.url || ref?.sourcePath
  })).filter((ref) => {
    const key = [ref.evidenceId, ref.sourceId, ref.url, ref.quote].join("|");
    if (!key.replace(/\|/g, "") || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isMalformedFundingEvent(event = {}) {
  const date = cleanText(event.date || event.fundingDate);
  return /^时间[：:]/.test(date)
    && ![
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
      .some((value) => cleanText(value));
}

function normalizeEventConfidence(value) {
  if (typeof value === "number") return value;
  const label = cleanText(value).toLowerCase();
  if (label === "high") return 0.9;
  if (label === "low") return 0.4;
  return 0.7;
}

function fieldAlias(fieldKey) {
  return fieldKey === "date" ? "fundingDate" : fieldKey === "amount" ? "fundingAmount" : "";
}

function isEmptyFundingValue(value) {
  return Array.isArray(value) ? value.length === 0 : !cleanText(value);
}

function stableHash(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

function cleanText(value) {
  return String(value || "").trim();
}

module.exports = {
  FUNDING_FIELDS,
  FUNDING_PARTICIPANT_FIELDS,
  buildFundingEventKey,
  buildFieldSourceRefs,
  claimsFromEvent,
  fundingEventsEquivalent,
  fundingClaimsFromCompanyIntro,
  fundingClaimsFromEvents,
  fundingEventsFromCompany,
  normalizeInvestorEntities,
  normalizeInvestorName
};
