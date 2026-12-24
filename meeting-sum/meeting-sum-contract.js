"use strict";

const crypto = require("node:crypto");

const MEETING_SUM_SCHEMA_VERSION = 1;
const REPORT_SECTION_KEYS = Object.freeze([
  "snapshot",
  "companyBasic",
  "positioning",
  "leadership",
  "products",
  "technology",
  "customers",
  "businessModel",
  "goToMarket",
  "marketCompetition",
  "operations",
  "financials",
  "funding",
  "strategy",
  "risks"
]);
const CLAIM_TYPES = Object.freeze([
  "reported",
  "externally_supported",
  "calculated",
  "analysis",
  "conflict"
]);
const CLAIM_CATEGORIES = Object.freeze([
  "general",
  "product_identity",
  "model_compatibility",
  "hardware_compatibility",
  "performance_benchmark",
  "official_adoption",
  "ecosystem_affiliation",
  "codebase_metric",
  "open_source_scope",
  "selection_driver",
  "research_output",
  "technology_principle",
  "industry_landscape",
  "competitor_comparison",
  "business_model",
  "peer_business_model"
]);
const TECHNOLOGY_TYPES = Object.freeze([
  "inference_engine",
  "model",
  "algorithm",
  "platform",
  "hardware",
  "other"
]);
const VERIFICATION_STATUSES = Object.freeze([
  "unverified",
  "source_consistent",
  "cross_supported",
  "authoritative_record",
  "conflicted"
]);
const COVERAGE_STATUSES = Object.freeze([
  "covered",
  "not_mentioned",
  "not_found",
  "search_failed",
  "not_applicable"
]);
const SOURCE_TYPES = Object.freeze([
  "user_pdf",
  "regulatory",
  "registry",
  "patent",
  "paper",
  "standard",
  "company_official",
  "management_statement",
  "investor",
  "customer",
  "partner",
  "media",
  "database",
  "web"
]);
const SOURCE_RELATIONS = Object.freeze([
  "target_company",
  "peer_company",
  "technology_project",
  "independent"
]);

function normalizeMeetingSumRequest(input = {}, { now = () => new Date().toISOString() } = {}) {
  const filename = clean(input.filename || input.file?.filename || input.file?.name);
  const mime = clean(input.mime || input.contentType || input.file?.mime || input.file?.contentType).toLowerCase();
  const dataBase64 = cleanBase64(input.dataBase64 || input.file?.dataBase64);
  const stagedPath = clean(input.stagedPath || input.file?.stagedPath);
  const requestedAt = normalizeDate(input.requestedAt) || now();
  const requestedCompanyName = clean(input.companyName || input.requestedCompanyName);
  const meetingAt = normalizeDate(input.meetingAt);
  const requestId = clean(input.requestId) || buildStableId("meeting_sum_request", [
    filename,
    requestedCompanyName,
    meetingAt,
    hashString(dataBase64 || stagedPath || requestedAt)
  ]);
  return {
    schemaVersion: MEETING_SUM_SCHEMA_VERSION,
    requestId,
    filename,
    mime,
    dataBase64,
    stagedPath,
    requestedCompanyName,
    meetingAt,
    instructions: cleanMultiline(input.instructions),
    focusTopics: uniqueStrings(input.focusTopics),
    knownFacts: uniqueStrings(input.knownFacts),
    requestedBy: clean(input.requestedBy),
    requestedAt
  };
}

function validateMeetingSumRequest(request = {}) {
  const errors = [];
  if (!request.filename) errors.push("PDF filename is required");
  if (!isPdfInput(request)) errors.push("meeting-sum only accepts PDF input");
  if (!request.dataBase64 && !request.stagedPath) errors.push("PDF data or stagedPath is required");
  return errors;
}

function isPdfInput(request = {}) {
  return /\.pdf$/i.test(clean(request.filename)) || clean(request.mime).toLowerCase() === "application/pdf";
}

function buildMeetingSumReportId({ request = {}, identity = {}, document = {} } = {}) {
  const subject = clean(identity.canonicalName || identity.legalName || request.requestedCompanyName);
  return buildStableId("meeting_sum_report", [
    subject,
    document.sha256 || request.requestId,
    request.meetingAt || request.requestedAt
  ]);
}

function normalizeClaim(value = {}, { fallbackId = "", now = () => new Date().toISOString() } = {}) {
  const text = cleanMultiline(value.text || value.claim || value.rawText);
  const claimType = CLAIM_TYPES.includes(value.claimType) ? value.claimType : "reported";
  const verificationStatus = VERIFICATION_STATUSES.includes(value.verificationStatus)
    ? value.verificationStatus
    : "unverified";
  const id = clean(value.id) || fallbackId || buildStableId("meeting_sum_claim", [
    value.subjectId,
    value.domain,
    value.metric,
    value.period,
    text
  ]);
  return {
    id,
    text,
    domain: clean(value.domain),
    subjectId: clean(value.subjectId),
    claimCategory: CLAIM_CATEGORIES.includes(value.claimCategory) ? value.claimCategory : "general",
    productName: clean(value.productName),
    technologyName: clean(value.technologyName),
    technologyType: TECHNOLOGY_TYPES.includes(value.technologyType) ? value.technologyType : "",
    relatedEntities: uniqueStrings(value.relatedEntities),
    comparisonTarget: clean(value.comparisonTarget),
    businessModelType: clean(value.businessModelType),
    peerCompany: clean(value.peerCompany),
    industryScope: clean(value.industryScope),
    metric: clean(value.metric),
    value: normalizeClaimValue(value.value),
    rawValue: clean(value.rawValue),
    unit: clean(value.unit),
    currency: normalizeCurrency(value.currency),
    period: clean(value.period),
    periodStart: normalizeDate(value.periodStart),
    periodEnd: normalizeDate(value.periodEnd),
    asOfDate: normalizeDate(value.asOfDate),
    scope: clean(value.scope),
    methodology: clean(value.methodology),
    claimType,
    verificationStatus,
    sourceRefs: uniqueStrings(value.sourceRefs || value.sourceIds),
    confidence: normalizeConfidence(value.confidence),
    observedAt: normalizeDate(value.observedAt) || now(),
    page: positiveInteger(value.page),
    formula: clean(value.formula),
    inputClaimIds: uniqueStrings(value.inputClaimIds),
    conflicts: normalizeConflicts(value.conflicts)
  };
}

function normalizeSource(value = {}, { fallbackId = "", now = () => new Date().toISOString() } = {}) {
  const url = clean(value.url || value.sourceUrl);
  const sourceType = SOURCE_TYPES.includes(value.sourceType) ? value.sourceType : "web";
  const id = clean(value.id || value.sourceId) || fallbackId || buildStableId("meeting_sum_source", [
    sourceType,
    url,
    value.filename,
    value.page
  ]);
  return {
    id,
    sourceType,
    title: clean(value.title || value.sourceTitle),
    url,
    filename: clean(value.filename),
    publisher: clean(value.publisher || value.sourceName),
    publisherIdentity: clean(value.publisherIdentity),
    matchedEntity: clean(value.matchedEntity),
    independenceKey: clean(value.independenceKey),
    relationToTarget: SOURCE_RELATIONS.includes(value.relationToTarget)
      ? value.relationToTarget
      : "",
    publishedAt: normalizeDate(value.publishedAt),
    retrievedAt: normalizeDate(value.retrievedAt) || now(),
    page: positiveInteger(value.page),
    bodyAvailable: value.bodyAvailable !== false,
    entityDecision: normalizeEntityDecision(value.entityDecision),
    authoritativeFor: uniqueStrings(value.authoritativeFor)
  };
}

function normalizeCoverage(value = {}) {
  return {
    domain: clean(value.domain),
    status: COVERAGE_STATUSES.includes(value.status) ? value.status : "not_mentioned",
    attemptedQueries: uniqueStrings(value.attemptedQueries),
    sourceRefs: uniqueStrings(value.sourceRefs || value.sourceIds),
    reason: clean(value.reason)
  };
}

function emptyReportSections() {
  return Object.fromEntries(REPORT_SECTION_KEYS.map((key) => [key, []]));
}

function normalizeReportSections(value = {}) {
  return Object.fromEntries(REPORT_SECTION_KEYS.map((key) => [
    key,
    normalizeReportItems(value[key])
  ]));
}

function normalizeReportItems(value) {
  const rows = Array.isArray(value) ? value : value ? [value] : [];
  return rows.map((item) => {
    if (typeof item === "string") return { text: cleanMultiline(item), claimIds: [], kind: "fact" };
    return {
      text: cleanMultiline(item?.text || item?.summary || item?.value),
      claimIds: uniqueStrings(item?.claimIds || item?.sourceClaimIds),
      kind: ["fact", "analysis", "conflict"].includes(item?.kind) ? item.kind : "fact"
    };
  }).filter((item) => item.text);
}

function isReportItemCompositionAllowed(sectionKey, item, claimById) {
  const claims = (item?.claimIds || []).map((id) => claimById.get(id)).filter(Boolean);
  if (!claims.length) return false;
  const categories = new Set(claims.map((claim) => claim.claimCategory)
    .filter((value) => value && value !== "general"));
  if (sectionKey === "products") {
    const products = new Set(claims.map((claim) => claim.productName).filter(Boolean));
    return products.size <= 1 && categories.size <= 2 && claims.length <= 4;
  }
  if (sectionKey === "businessModel") {
    const hasPeer = claims.some((claim) => claim.claimCategory === "peer_business_model");
    const hasTarget = claims.some((claim) => claim.claimCategory !== "peer_business_model");
    return !(hasPeer && hasTarget);
  }
  if (sectionKey === "technology") {
    const hasIndustry = claims.some((claim) => [
      "industry_landscape",
      "competitor_comparison"
    ].includes(claim.claimCategory));
    const hasCompanyTechnology = claims.some((claim) => ![
      "industry_landscape",
      "competitor_comparison"
    ].includes(claim.claimCategory));
    return !(hasIndustry && hasCompanyTechnology);
  }
  return true;
}

function normalizeIdentity(value = {}) {
  return {
    canonicalName: clean(value.canonicalName || value.companyName),
    legalName: clean(value.legalName),
    englishName: clean(value.englishName),
    aliases: uniqueStrings(value.aliases),
    website: clean(value.website),
    domain: clean(value.domain),
    headquarters: clean(value.headquarters),
    foundedAt: normalizeDate(value.foundedAt),
    industry: clean(value.industry),
    stage: clean(value.stage),
    confidence: normalizeConfidence(value.confidence),
    ambiguous: Boolean(value.ambiguous),
    candidateNames: uniqueStrings(value.candidateNames),
    rationale: clean(value.rationale)
  };
}

function buildStableId(prefix, parts = []) {
  const key = parts.map((part) => clean(part)).filter(Boolean).join("|");
  return `${prefix}_${crypto.createHash("sha256").update(key || prefix).digest("hex").slice(0, 20)}`;
}

function hashString(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex");
}

function normalizeClaimValue(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  return clean(value);
}

function normalizeConflicts(values = []) {
  return (Array.isArray(values) ? values : []).map((item) => ({
    claimId: clean(item?.claimId),
    reason: clean(item?.reason)
  })).filter((item) => item.claimId || item.reason);
}

function normalizeEntityDecision(value) {
  return ["accepted", "rejected", "unknown"].includes(value) ? value : "unknown";
}

function normalizeCurrency(value) {
  const normalized = clean(value).toUpperCase();
  return /^[A-Z]{3}$/.test(normalized) ? normalized : "";
}

function normalizeConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function normalizeDate(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function uniqueStrings(values = []) {
  const list = Array.isArray(values) ? values : [values];
  return [...new Set(list.map(clean).filter(Boolean))];
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function cleanMultiline(value) {
  return String(value || "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function cleanBase64(value) {
  return String(value || "").replace(/\s+/g, "");
}

module.exports = {
  CLAIM_CATEGORIES,
  CLAIM_TYPES,
  COVERAGE_STATUSES,
  MEETING_SUM_SCHEMA_VERSION,
  REPORT_SECTION_KEYS,
  SOURCE_TYPES,
  SOURCE_RELATIONS,
  TECHNOLOGY_TYPES,
  VERIFICATION_STATUSES,
  buildMeetingSumReportId,
  buildStableId,
  emptyReportSections,
  hashString,
  isPdfInput,
  isReportItemCompositionAllowed,
  normalizeClaim,
  normalizeCoverage,
  normalizeIdentity,
  normalizeMeetingSumRequest,
  normalizeReportSections,
  normalizeSource,
  validateMeetingSumRequest
};
