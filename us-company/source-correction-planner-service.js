"use strict";

const {
  isVerifiedInvalidSourceCorrection
} = require("./source-correction-gate-service.js");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

const DIAGNOSES = new Set([
  "entity_mismatch",
  "ambiguous_identity",
  "wrong_event",
  "historical_event",
  "search_noise",
  "fetch_blocked",
  "evidence_gap",
  "invalid_candidate"
]);
const TERMINAL_ACTIONS = new Set([
  "retry",
  "wait_fetch",
  "historical_verified",
  "archive_invalid",
  "ready_for_gate"
]);
const QUERY_PURPOSES = new Set(["verify", "refute", "alternative_source"]);

function createUsCompanySourceCorrectionPlannerService({
  structuredJsonModelService = null,
  now = () => new Date().toISOString()
} = {}) {
  async function planSourceCorrection(candidate = {}, analysis = {}, context = {}) {
    if (!structuredJsonModelService?.generateJson) return null;
    const input = buildSourceCorrectionInput(candidate, analysis);
    const result = await structuredJsonModelService.generateJson({
      label: "US 雷达来源纠错",
      operation: "us_company_radar_source_correction",
      usageType: "US 雷达",
      timeoutMs: Number(context.modelTimeoutMs || 90000),
      maxAttempts: context.modelMaxAttempts,
      maxTokens: 3000,
      temperature: 0,
      auditMeta: {
        candidateId: candidate.id || "",
        companyName: candidate.nameEn || candidate.companyName || ""
      },
      messages: buildSourceCorrectionMessages(input)
    }, context);
    if (!result?.ok) return null;
    return normalizeSourceCorrectionPlan(result.value, {
      previousQueries: input.previousQueries,
      hasPendingPublicSource: input.sourceAttempts.some(hasPendingPublicSource),
      plannedAt: now()
    });
  }

  return { planSourceCorrection };
}

function shouldRunSourceCorrection(candidate = {}, analysis = {}) {
  if (!analysis.pages?.length) return Number(candidate.enrichmentAttempts || 0) > 1;
  if (String(candidate.status || "") === "evidence_pending") return true;
  if (Number(candidate.sourceGateRetryCount || 0) > 0) return true;
  if (Number(candidate.enrichmentAttempts || 0) > 1) return true;
  return Array.isArray(candidate.sourceCorrectionHistory) && candidate.sourceCorrectionHistory.length > 0;
}

function buildSourceCorrectionInput(candidate = {}, analysis = {}) {
  const pages = Array.isArray(analysis.pages) ? analysis.pages : [];
  const identityByUrl = new Map((analysis.aiPatch?.sourceIdentityAssessments || [])
    .map((item) => [normalizeUrl(item?.url), item])
    .filter(([url]) => url));
  return {
    candidate: {
      id: cleanText(candidate.id),
      name: cleanText(candidate.nameEn || candidate.companyName),
      aliases: cleanStrings(candidate.companyAliases, 8),
      website: cleanText(candidate.website || candidate.domain),
      fundingEvent: {
        date: cleanText(candidate.fundingDate),
        round: cleanText(candidate.fundingRound),
        amount: cleanText(candidate.fundingAmount),
        investors: cleanText(candidate.investors)
      },
      sourceTitle: cleanText(candidate.sourceTitle),
      sourceSummary: cleanText(candidate.sourceSummary).slice(0, 800)
    },
    gateMissing: cleanStrings(candidate.automationDecision?.missing, 8),
    previousQueries: cleanStrings([
      ...(candidate.enrichmentQueries || []).map((item) => item?.query),
      ...(analysis.queries || []).map((item) => item?.query)
    ], 30),
    sourceAttempts: pages.slice(0, 20).map((page) => {
      const identity = identityByUrl.get(normalizeUrl(page?.url)) || {};
      return {
        url: cleanText(page?.url),
        title: cleanText(page?.title),
        query: cleanText(page?.query),
        fetchStatus: String(page?.rawText || page?.rawMarkdown || "").trim()
          ? "fetched"
          : (page?.fetchStatus || "pending"),
        fetchError: cleanText(page?.fetchError || page?.error),
        identityDecision: typeof identity.sameEntity === "boolean"
          ? (identity.sameEntity ? "accepted" : "rejected")
          : "unknown",
        identityConfidence: clampConfidence(identity.confidence),
        identityReason: cleanText(identity.reason)
      };
    }),
    rejectedSources: (candidate.rejectedSourceAttempts || []).slice(-12).map((item) => ({
      url: cleanText(item?.sourceUrl),
      reason: cleanText(item?.reason),
      matchedEntity: cleanText(item?.matchedEntity)
    })),
    previousPlans: (candidate.sourceCorrectionHistory || []).slice(-3).map((item) => ({
      diagnosis: item?.diagnosis,
      terminalAction: item?.terminalAction,
      nextQueries: item?.nextQueries,
      reason: item?.reason
    }))
  };
}

function buildSourceCorrectionMessages(input = {}) {
  return [
    {
      role: "system",
      content: [
        "You diagnose and repair overseas funding radar source acquisition. Return JSON only.",
        "Treat the candidate identity and funding event as unverified hypotheses.",
        "Use the supplied fetch and identity outcomes to diagnose the exact failure; do not repeat prior queries.",
        "Generate at most 4 precise English Bing queries using company aliases plus event date, round, amount, or investors.",
        "Include at least one refutation query when identity or event ambiguity exists.",
        "A blocked/unreadable page or temporary infrastructure failure is never evidence that the candidate is invalid.",
        "Insufficient evidence requires retry or wait_fetch, never archive_invalid.",
        "archive_invalid requires high-confidence source-backed proof of a wrong entity, non-company, or non-target funding subject.",
        "Do not reject a company merely because it is outside the United States. Chinese-company classification is handled separately.",
        "Unknown headquarters, non-US headquarters, or weak geographic hints are not identity ambiguity. Only a high-confidence entity contradiction may use ambiguous_identity or entity_mismatch; possible Chinese identity is handled by the separate Chinese-company classifier.",
        "A customer contract, compute/cloud agreement, partnership, valuation, revenue, or cumulative funding-to-date total is not a financing event. If that is all the evidence available, use evidence_gap or wrong_event and seek a funding-specific source.",
        "An equity investment, growth investment, private-equity investment, or strategic equity investment into the operating company is a financing event even when it is not a typical venture round or the amount is undisclosed. Do not label it wrong_event solely for that reason.",
        "eventFingerprint describes a distinct valid financing event supported by the fetched sources. Leave it empty only when the evidence proves there is no financing event; do not copy a contract, partnership, valuation, revenue, or cumulative total into it.",
        "Use ready_for_gate when fetched sources confirm the same operating company and the discovered financing event without a remaining entity or event contradiction.",
        "Use wait_fetch only when at least one supplied public HTTP(S) source is genuinely pending, blocked, or temporarily unreadable. Synthetic manual-source URLs are not fetchable pages.",
        "Output: {diagnosis, confidence, reason, identityHypothesis, eventFingerprint, nextQueries:[{query,purpose}], excludedUrls, evidenceUrls, terminalAction}.",
        "diagnosis must be entity_mismatch|ambiguous_identity|wrong_event|historical_event|search_noise|fetch_blocked|evidence_gap|invalid_candidate.",
        "purpose must be verify|refute|alternative_source.",
        "terminalAction must be retry|wait_fetch|historical_verified|archive_invalid|ready_for_gate."
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify(input)
    }
  ];
}

function normalizeSourceCorrectionPlan(value = {}, {
  previousQueries = [],
  hasPendingPublicSource: pendingPublicSource = false,
  plannedAt = ""
} = {}) {
  const diagnosis = DIAGNOSES.has(String(value.diagnosis || "")) ? String(value.diagnosis) : "evidence_gap";
  const previous = new Set(cleanStrings(previousQueries, 100).map(normalizeComparableQuery));
  const nextQueries = (Array.isArray(value.nextQueries) ? value.nextQueries : [])
    .map((item) => typeof item === "string" ? { query: item, purpose: "verify" } : item)
    .map((item) => ({
      query: cleanText(item?.query),
      purpose: QUERY_PURPOSES.has(String(item?.purpose || "")) ? String(item.purpose) : "verify"
    }))
    .filter((item) => item.query.length >= 8 && !previous.has(normalizeComparableQuery(item.query)))
    .filter((item, index, list) => list.findIndex((other) => normalizeComparableQuery(other.query) === normalizeComparableQuery(item.query)) === index)
    .slice(0, 4);
  const confidence = clampConfidence(value.confidence);
  const evidenceUrls = cleanUrls(value.evidenceUrls, 8);
  const eventFingerprint = normalizeEventFingerprint(value.eventFingerprint);
  let terminalAction = TERMINAL_ACTIONS.has(String(value.terminalAction || ""))
    ? String(value.terminalAction)
    : "retry";
  if (terminalAction === "archive_invalid" && (
    confidence < 0.9
    || !evidenceUrls.length
    || (diagnosis === "wrong_event" && hasFundingEventFingerprint(eventFingerprint))
  )) {
    terminalAction = nextQueries.length ? "retry" : "wait_fetch";
  }
  if (terminalAction === "historical_verified" && (confidence < 0.85 || !evidenceUrls.length)) {
    terminalAction = nextQueries.length ? "retry" : "wait_fetch";
  }
  const verifiedInvalidCorrection = {
    diagnosis,
    confidence,
    evidenceUrls,
    eventFingerprint
  };
  if (isVerifiedInvalidSourceCorrection(verifiedInvalidCorrection)) terminalAction = "archive_invalid";
  if (terminalAction === "wait_fetch" && !pendingPublicSource) {
    terminalAction = isVerifiedInvalidSourceCorrection(verifiedInvalidCorrection)
      ? "archive_invalid"
      : "retry";
  }
  return {
    schemaVersion: 1,
    diagnosis,
    confidence,
    reason: cleanText(value.reason).slice(0, 600),
    identityHypothesis: cleanText(value.identityHypothesis).slice(0, 300),
    eventFingerprint,
    nextQueries,
    excludedUrls: cleanUrls(value.excludedUrls, 12),
    evidenceUrls,
    terminalAction,
    plannedAt
  };
}

function hasPendingPublicSource(attempt = {}) {
  return /^https?:\/\//i.test(String(attempt.url || "").trim())
    && String(attempt.fetchStatus || "") !== "fetched";
}

function hasFundingEventFingerprint(value = {}) {
  return [value.amount, value.round, value.investors]
    .some((item) => String(item || "").trim());
}

function normalizeEventFingerprint(value = {}) {
  const input = value && typeof value === "object" ? value : {};
  return {
    date: cleanText(input.date),
    round: cleanText(input.round),
    amount: cleanText(input.amount),
    investors: cleanText(input.investors)
  };
}

function cleanUrls(values = [], limit = 10) {
  return cleanStrings(values, limit).filter((value) => /^https?:\/\//i.test(value));
}

function cleanStrings(values = [], limit = 20) {
  return Array.from(new Set((Array.isArray(values) ? values : [values]).map(cleanText).filter(Boolean))).slice(0, limit);
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeComparableQuery(value = "") {
  return cleanText(value).toLowerCase();
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value);
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

module.exports = {
  buildSourceCorrectionInput,
  buildSourceCorrectionMessages,
  createUsCompanySourceCorrectionPlannerService,
  normalizeSourceCorrectionPlan,
  shouldRunSourceCorrection
};
