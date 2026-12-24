"use strict";

const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { Result } = require("../../shared/result.js");
const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const { executeModelRequest } = require("../../ai/model-request-executor.js");
const { parseJsonObject } = require("../../ai/model-json-response.js");
const { normalizeInvestorEntities } = require("./investor-entity-normalizer.js");
const { normalizeFundingDate } = require("./funding-date-normalizer.js");
const { findCompatibleFundingDateMention } = require("./funding-date-evidence-service.js");
const { createFundingReviewCheckpoint } = require("./funding-review-checkpoint.js");

function createFundingParticipantReviewAiService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = getRuntimeEnvValue,
  recordUsage = recordTokenUsage
} = {}) {
  async function reviewCompanyFunding(company = {}, events = [], pages = [], context = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const usablePages = normalizePages(pages);
    if (!usablePages.length) return !apiKey && config.requiresApiKey !== false
      ? Result.fail("Historical funding review model is not configured")
      : Result.ok({ reviews: unresolvedReviews(events, "source_page_unavailable") });
    const messages = buildHistoricalFundingReviewMessages(company, events, usablePages);
    try {
      context.signal?.throwIfAborted?.();
      const checkpoint = createFundingReviewCheckpoint({ context, config, messages });
      const restored = checkpoint?.restore();
      if (restored) return Result.ok({ reviews: restored, checkpointReused: true, checkpointReviewedAt: checkpoint.reviewedAt() });
      if (!apiKey && config.requiresApiKey !== false) return Result.fail("Historical funding review model is not configured");
      const auditMeta = { companyId: company.id || "", companyName: company.title || "" };
      const result = await executeModelRequest({
        config,
        apiKey,
        label: "公司融资参与方语义复核",
        operation: "shared_company_funding_participant_review",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs: Number(
          readRuntimeEnv("DEEPSEEK_FUNDING_PARTICIPANT_REVIEW_TIMEOUT_MS")
          || readRuntimeEnv("DEEPSEEK_US_FUNDING_REVIEW_TIMEOUT_MS")
          || 90000
        ),
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        readRuntimeEnv,
        auditMeta,
        usage: { type: "公司融资参与方复核", meta: auditMeta },
        httpErrorLabel: "Historical funding review",
        beforeSuccessSettlement: checkpoint
          ? ({ value }) => checkpoint.save(value).catch(error => {
            throw Object.assign(error, { code: "FUNDING_REVIEW_CHECKPOINT_UNCONFIRMED" });
          })
          : undefined,
        parseResponse: (body) => {
          const parsed = parseJsonObject(body.choices?.[0]?.message?.content || "{}");
          const reviews = normalizeHistoricalFundingReviews(parsed, events, usablePages);
          if ((reviews.length && reviews.some((review) => review.decision === "unresolved"))
            || hasUnsupportedNamedInvestorEvidence(parsed, usablePages)) {
            throw new FundingReviewValidationError(reviews);
          }
          return reviews;
        }
      });
      return Result.ok({ reviews: result.value });
    } catch (error) {
      if (context.signal?.aborted) throw error;
      if (error instanceof FundingReviewValidationError) {
        return Result.ok({ reviews: error.reviews });
      }
      await appendAuditEvent?.("company.funding_participant_review.failed", {
        actor: context.actor || "公司融资参与方复核",
        companyId: company.id || "",
        companyName: company.title || "",
        reason: error.message || String(error)
      }).catch(() => {});
      return Result.fail(error, { reviews: unresolvedReviews(events, "model_review_failed") });
    }
  }
  return { reviewCompanyFunding };
}

const createHistoricalFundingReviewAiService = createFundingParticipantReviewAiService;

class FundingReviewValidationError extends Error {
  constructor(reviews = []) {
    super("Historical funding review evidence validation failed");
    this.name = "FundingReviewValidationError";
    this.reviews = reviews;
  }
}

function buildHistoricalFundingReviewMessages(company = {}, events = [], pages = []) {
  const eventPayload = events.map((event) => ({
    eventId: event.id,
    date: event.date || "",
    round: event.round || "",
    amount: event.amount || "",
    equityInvestors: participantPayload(event.equityInvestors || event.investors),
    investors: participantPayload(event.equityInvestors || event.investors),
    debtProviders: participantPayload(event.debtProviders),
    otherParticipants: participantPayload(event.otherParticipants),
    valuation: event.valuation || "",
    transactionQualifier: event.transactionQualifier || "",
    sourceUrls: (event.sourceRefs || []).map((ref) => ref?.url).filter(Boolean)
  }));
  const pagePayload = pages.map((page) => ({ url: page.url, title: page.title, text: page.text.slice(0, 12000) }));
  return [
    {
      role: "system",
      content: [
        "You review historical startup funding facts using only the supplied source pages.",
        "Return JSON only: {\"reviews\":[{\"eventId\":\"\",\"decision\":\"accept|repair|reject|unresolved\",\"date\":\"\",\"dateEvidenceQuote\":\"\",\"round\":\"\",\"amount\":\"\",\"valuation\":\"\",\"transactionQualifier\":\"\",\"sourceUrl\":\"\",\"eventEvidenceQuote\":\"\",\"participants\":[{\"name\":\"\",\"isNamedEntity\":true,\"entityType\":\"organization|person|unknown\",\"financingRole\":\"equity_investor|debt_provider|other\",\"role\":\"lead|participant|lender|advisor|underwriter|\",\"participationEvidenceQuote\":\"\",\"typeEvidenceQuote\":\"\",\"confidence\":0.0}],\"reason\":\"\"}]}.",
        "Review every eventId exactly once. Use unresolved when the supplied pages do not verify the event.",
        "Quotes must be short exact excerpts from the supplied page. Never invent a quote.",
        "A participant must be a named organization or named individual explicitly identified as participating in that financing event. Generic groups such as existing investors, angel investors, other investors, or an unnamed venture firm are not named entities and must not be emitted.",
        "Classify equity investors, debt or credit providers, and other transaction participants separately. Never put a lender or debt provider in equity_investor.",
        "Closing-stage phrases such as first close, initial close, second close, final close, 第一次关闭 or 第二次关闭 belong only in transactionQualifier and are never participant names.",
        "List every named participant explicitly supported by the supplied source for the event; do not silently omit one because its entity type is unclear.",
        "Remove prose such as led by, participation from, with participation, loan provided by, and including from participant names; express it only as role.",
        "Set entityType to person or organization only when the source text supports that type. Otherwise use unknown. Never classify from the name alone.",
        "Do not move valuation into amount. Preserve the currency explicitly stated by the source in amount; when the input omits currency but the source states one, repair amount to include that currency.",
        "Use the most precise event or announcement date explicitly present in the source and never invent a month or day.",
        "When date is non-empty, dateEvidenceQuote must include the complete exact date context needed to support the same precision (for example 2019 March or May 28, 2026), and date must be its equivalent ISO value.",
        "If multiple input rows describe the same financing event, repair the best-supported row and reject the duplicate rows. Cite the same source event sentence for each duplicate rejection."
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({ company: { id: company.id || "", title: company.title || company.nameEn || "" }, events: eventPayload, sources: pagePayload })
    }
  ];
}

function normalizeHistoricalFundingReviews(parsed = {}, events = [], pages = []) {
  const rawById = new Map((Array.isArray(parsed.reviews) ? parsed.reviews : []).map((review) => [String(review?.eventId || "").trim(), review]));
  const pageByUrl = new Map(pages.map((page) => [normalizeUrl(page.url), page]));
  return events.map((event) => normalizeReview(rawById.get(String(event.id || "")), event, pageByUrl));
}

function normalizeReview(raw, event, pageByUrl) {
  if (!raw) return unresolvedReview(event, "model_review_missing");
  const decision = ["accept", "repair", "reject", "unresolved"].includes(raw.decision) ? raw.decision : "unresolved";
  const page = pageByUrl.get(normalizeUrl(raw.sourceUrl));
  const eventQuote = cleanText(raw.eventEvidenceQuote, 500);
  if (decision === "unresolved" || !page || !quoteSupported(page.text, eventQuote)) return unresolvedReview(event, "source_evidence_not_verified");
  if (decision === "reject") return { eventId: event.id, decision, event: null, reason: cleanText(raw.reason, 240), sourceUrl: page.url };
  const existingDate = normalizeFundingDate(event.date || "");
  const proposedDate = normalizeFundingDate(raw.date || "");
  const proposedDateSupported = !proposedDate.value
    || dateEvidenceSupported(page.text, raw.dateEvidenceQuote, proposedDate);
  const date = proposedDate.value && proposedDateSupported ? proposedDate : existingDate;
  const rawParticipants = Array.isArray(raw.participants)
    ? raw.participants
    : (Array.isArray(raw.investors) ? raw.investors.map((item) => ({
        ...item,
        financingRole: item.financingRole || "equity_investor"
      })) : []);
  const hasUnsupportedParticipant = rawParticipants.some((participant) => (
    participant?.isNamedEntity === true && !participationSupported(page.text, participant)
  ));
  const supportedParticipants = rawParticipants.flatMap((participant) => {
    if (participant?.isNamedEntity !== true || !participationSupported(page.text, participant)) return [];
    const typeQuote = cleanText(participant?.typeEvidenceQuote, 500);
    const requestedType = ["organization", "person"].includes(participant?.entityType)
      ? participant.entityType
      : "unknown";
    const entityType = requestedType !== "unknown" && quoteSupported(page.text, typeQuote) ? requestedType : "unknown";
    const financingRole = normalizeFinancingRole(participant.financingRole);
    if (!financingRole) return [];
    const evidenceText = cleanText(participant.participationEvidenceQuote, 500);
    return [{
      name: participant?.name,
      entityType,
      role: participant?.role,
      financingRole,
      status: "accepted",
      confidence: participant?.confidence,
      evidenceText,
      sourceRefs: [{
        url: page.url,
        title: page.title,
        quote: evidenceText,
        sourceType: "historical_funding_review",
        sourceTrust: "reviewed_source"
      }]
    }];
  });
  const reviewedParticipants = normalizeInvestorEntities(supportedParticipants);
  const retainedParticipants = existingParticipants(event);
  const participantEvidenceUnavailable = !reviewedParticipants.length
    && (hasUnsupportedParticipant || retainedParticipants.length > 0);
  const participants = participantEvidenceUnavailable
    ? retainedParticipants
    : reviewedParticipants;
  const equityInvestors = participantsForRole(participants, "equity_investor");
  const debtProviders = participantsForRole(participants, "debt_provider");
  const otherParticipants = participantsForRole(participants, "other");
  const sourceRef = {
    url: page.url,
    title: page.title,
    quote: eventQuote,
    sourceType: "historical_funding_review",
    sourceTrust: "reviewed_source"
  };
  return {
    eventId: event.id,
    decision,
    reason: cleanText(raw.reason, 240),
    sourceUrl: page.url,
    event: {
      id: event.id,
      type: event.type || "financing_round",
      date: date.value,
      datePrecision: date.precision,
      dateQualifier: date.qualifier,
      fieldReviewStatuses: proposedDate.value && !proposedDateSupported
        ? { ...(event.fieldReviewStatuses || {}), date: "pending" }
        : { ...(event.fieldReviewStatuses || {}) },
      validationWarnings: Array.from(new Set([
        ...(event.validationWarnings || []),
        ...(proposedDate.value && !proposedDateSupported ? ["date_evidence_not_verified"] : []),
        ...(hasUnsupportedParticipant ? ["unsupported_participant_evidence_dropped"] : [])
      ])),
      round: cleanText(raw.round || event.round, 100),
      amount: cleanText(raw.amount || event.amount, 100),
      equityInvestors,
      debtProviders,
      otherParticipants,
      investorEntities: equityInvestors,
      investors: equityInvestors.map((item) => item.name).join(", "),
      valuation: cleanText(raw.valuation || event.valuation, 120),
      transactionQualifier: cleanText(raw.transactionQualifier || event.transactionQualifier, 120),
      sourceUrl: page.url,
      sourceTitle: page.title,
      sourceType: "historical_funding_review",
      sourceStrength: "reviewed_source",
      reviewStatus: "reviewed",
      participantReviewStatus: participantEvidenceUnavailable ? "unresolved" : "reviewed",
      investorReviewStatus: participantEvidenceUnavailable ? "unresolved" : "reviewed",
      fieldEvidence: buildParticipantFieldEvidence({
        equityInvestors,
        debtProviders,
        otherParticipants,
        sourceRef,
        pending: participantEvidenceUnavailable
      })
    }
  };
}

function participantPayload(value) {
  return (Array.isArray(value) ? value : []).map((item) => ({
    name: item?.name || item,
    entityType: item?.entityType || "unknown",
    role: item?.role || "",
    financingRole: item?.financingRole || ""
  }));
}

function existingParticipants(event = {}) {
  const modern = [
    ...withFinancingRole(event.equityInvestors, "equity_investor"),
    ...withFinancingRole(event.debtProviders, "debt_provider"),
    ...withFinancingRole(event.otherParticipants, "other")
  ];
  if (modern.length) return normalizeInvestorEntities(modern);
  return normalizeInvestorEntities(event.investors || event.investorEntities || [], {
    financingRole: "equity_investor"
  });
}

function withFinancingRole(value, financingRole) {
  return (Array.isArray(value) ? value : []).map((item) => (
    typeof item === "object"
      ? { ...item, financingRole: item.financingRole || financingRole }
      : { name: item, financingRole }
  ));
}

function participantsForRole(participants = [], financingRole) {
  return participants.filter((participant) => participant.financingRole === financingRole);
}

function normalizeFinancingRole(value = "") {
  const role = String(value || "").trim().toLowerCase();
  return ["equity_investor", "debt_provider", "other"].includes(role) ? role : "";
}

function buildParticipantFieldEvidence({
  equityInvestors = [],
  debtProviders = [],
  otherParticipants = [],
  sourceRef,
  pending = false
} = {}) {
  return Object.fromEntries([
    ["equityInvestors", equityInvestors],
    ["debtProviders", debtProviders],
    ["otherParticipants", otherParticipants]
  ].filter(([, participants]) => participants.length).map(([fieldKey, participants]) => [
    fieldKey,
    {
      status: pending ? "pending" : "accepted",
      confidence: participants.reduce((lowest, item) => Math.min(lowest, item.confidence ?? 1), 1),
      sourceRefs: participants.flatMap((item) => item.sourceRefs || []).length
        ? participants.flatMap((item) => item.sourceRefs || [])
        : [sourceRef],
      projectionEligible: !pending
    }
  ]));
}

function dateEvidenceSupported(sourceText = "", evidenceQuote = "", normalizedDate = {}) {
  const quote = cleanText(evidenceQuote, 500);
  if (!quoteSupported(sourceText, quote, 4)) return false;
  const mention = findCompatibleFundingDateMention(quote, normalizedDate, {
    requireFundingContext: false
  });
  return mention?.normalized?.precision === normalizedDate.precision;
}

function normalizePages(pages = []) {
  const seen = new Set();
  return (Array.isArray(pages) ? pages : []).flatMap((page) => {
    const url = normalizeUrl(page?.url);
    const text = String(page?.text || page?.rawText || page?.rawMarkdown || "").trim();
    if (!url || text.length < 20 || seen.has(url)) return [];
    seen.add(url);
    return [{ url: page.url, title: cleanText(page.title, 200), text }];
  });
}

function unresolvedReviews(events, reason) {
  return events.map((event) => unresolvedReview(event, reason));
}

function unresolvedReview(event, reason) {
  return { eventId: event.id, decision: "unresolved", event: { ...event, reviewStatus: "unresolved" }, reason, sourceUrl: "" };
}

function quoteSupported(sourceText = "", quote = "", minLength = 12) {
  const source = normalizeQuote(sourceText);
  const target = normalizeQuote(quote);
  return target.length >= minLength && source.includes(target);
}

function hasUnsupportedNamedInvestorEvidence(parsed = {}, pages = []) {
  const pageByUrl = new Map(normalizePages(pages).map((page) => [normalizeUrl(page.url), page]));
  return (Array.isArray(parsed.reviews) ? parsed.reviews : []).some((review) => {
    const page = pageByUrl.get(normalizeUrl(review?.sourceUrl));
    if (!page) return false;
    const participants = Array.isArray(review.participants)
      ? review.participants
      : (Array.isArray(review.investors) ? review.investors : []);
    return participants.some((participant) => participant?.isNamedEntity === true
      && !participationSupported(page.text, participant));
  });
}

function participationSupported(sourceText = "", investor = {}) {
  if (quoteSupported(sourceText, investor?.participationEvidenceQuote)) return true;
  const name = normalizeQuote(investor?.name);
  if (name.length < 2) return false;
  return String(sourceText || "").split(/[.!?。！？\n]+/).some((sentence) => {
    const normalized = normalizeQuote(sentence);
    return normalized.includes(name) && /\b(?:invest|investor|participat|led|co-led|backed|support|round)\w*\b/i.test(normalized);
  });
}

function normalizeQuote(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
}

function normalizeUrl(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return text.replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase();
  }
}

function cleanText(value, limit) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
}

function modelRequestUrl(config = {}) {
  const url = String(config.baseUrl || "").replace(/\/+$/, "");
  return /\/chat\/completions(?:\?.*)?$/.test(url) ? url : `${url}/chat/completions`;
}

module.exports = {
  buildHistoricalFundingReviewMessages,
  createFundingParticipantReviewAiService,
  createHistoricalFundingReviewAiService,
  dateEvidenceSupported,
  hasUnsupportedNamedInvestorEvidence,
  normalizeHistoricalFundingReviews,
  participationSupported,
  quoteSupported
};
