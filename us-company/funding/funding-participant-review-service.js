"use strict";

const { Result } = require("../../shared/result.js");
const { buildFundingEventKey } = require("../../shared-company/funding/funding-claim-model.js");
const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });

function createUsCompanyFundingParticipantReviewService({
  reviewCompanyFunding = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  async function reviewCandidate(candidate = {}, { sources = [], context = {} } = {}) {
    const events = stabilizeFundingEventIds(candidate);
    const stableCandidate = events === candidate.fundingEvents
      ? candidate
      : { ...candidate, fundingEvents: events };
    const reviewableEvents = events.filter(needsParticipantReview);
    if (!reviewableEvents.length) {
      return Result.ok({ candidate: stableCandidate, status: "not_required", reviewedEventIds: [], unresolvedEventIds: [] });
    }
    if (typeof reviewCompanyFunding !== "function") {
      return retainedResult(stableCandidate, reviewableEvents, {
        status: "not_configured",
        reason: "funding_participant_review_not_configured"
      });
    }
    const pages = buildFundingEvidencePages(stableCandidate, sources);
    let result;
    try {
      result = await reviewCompanyFunding(stableCandidate, reviewableEvents, pages, context);
    } catch (error) {
      if (context.signal?.aborted) throw error;
      result = Result.fail(error);
    }
    if (!result?.ok) {
      await recordFailure(stableCandidate, reviewableEvents, result?.error || "funding_participant_review_failed", context);
      return retainedResult(stableCandidate, reviewableEvents, {
        status: "failed",
        reason: result?.error || "funding_participant_review_failed"
      });
    }

    const reviews = Array.isArray(result.reviews) ? result.reviews : [];
    const reviewByEventId = new Map(reviews.map((review) => [String(review?.eventId || ""), review]));
    const reviewedEventIds = [];
    const unresolvedEventIds = [];
    const nextEvents = events.flatMap((event) => {
      if (!reviewableEvents.includes(event)) return [event];
      const eventId = String(event.id || "");
      const review = reviewByEventId.get(eventId);
      if (!review || review.decision === "unresolved" || hasUnresolvedParticipantReview(review.event)) {
        unresolvedEventIds.push(eventId);
        return [event];
      }
      reviewedEventIds.push(eventId);
      if (review.decision === "reject") return [];
      return review.event ? [review.event] : [event];
    });
    const status = unresolvedEventIds.length ? "partial" : "reviewed";
    const nextCandidate = {
      ...stableCandidate,
      fundingEvents: nextEvents,
      fundingParticipantReview: {
        status,
        attemptedAt: now(),
        reviewedEventIds,
        unresolvedEventIds,
        reason: unresolvedEventIds.length ? "funding_participant_review_unresolved" : ""
      }
    };
    await appendAuditEvent("us_company.funding_participant_review.completed", {
      actor: context.actor || "US radar",
      companyId: stableCandidate.id || stableCandidate.usCompanyId || "",
      companyName: stableCandidate.title || stableCandidate.nameEn || stableCandidate.companyName || "",
      status,
      reviewedEventIds,
      unresolvedEventIds
    }).catch(() => {});
    return Result.ok({ candidate: nextCandidate, status, reviewedEventIds, unresolvedEventIds });
  }

  async function recordFailure(candidate, events, reason, context) {
    await appendAuditEvent("us_company.funding_participant_review.failed", {
      actor: context.actor || "US radar",
      companyId: candidate.id || candidate.usCompanyId || "",
      companyName: candidate.title || candidate.nameEn || candidate.companyName || "",
      eventIds: events.map((event) => event.id || "").filter(Boolean),
      reason
    }).catch(() => {});
  }

  function retainedResult(candidate, events, { status, reason }) {
    const unresolvedEventIds = events.map((event) => String(event.id || "")).filter(Boolean);
    return Result.ok({
      status,
      reviewedEventIds: [],
      unresolvedEventIds,
      candidate: {
        ...candidate,
        fundingParticipantReview: {
          status,
          attemptedAt: now(),
          reviewedEventIds: [],
          unresolvedEventIds,
          reason
        }
      }
    });
  }

  return { reviewCandidate };
}

function needsParticipantReview(event = {}) {
  const reviewStatuses = [event.participantReviewStatus, event.investorReviewStatus].filter(Boolean);
  if (reviewStatuses.length && reviewStatuses.every((status) => status === "reviewed")) return false;
  return [
    event.equityInvestors,
    event.debtProviders,
    event.otherParticipants,
    event.investorEntities,
    event.investors
  ].some(hasNamedParticipant);
}

function stabilizeFundingEventIds(candidate = {}) {
  const events = Array.isArray(candidate.fundingEvents) ? candidate.fundingEvents : [];
  if (events.every((event) => String(event?.id || event?.eventId || "").trim())) return events;
  const companyId = String(candidate.id || candidate.usCompanyId || "").trim();
  return events.map((event, index) => {
    if (String(event?.id || event?.eventId || "").trim()) return event;
    return { ...event, id: buildFundingEventKey(event, index, companyId) };
  });
}

function hasNamedParticipant(value) {
  if (Array.isArray(value)) {
    return value.some((item) => String(item?.name || item || "").trim());
  }
  return Boolean(String(value || "").trim());
}

function hasUnresolvedParticipantReview(event = {}) {
  if (!event) return false;
  return event.reviewStatus === "unresolved"
    || [event.participantReviewStatus, event.investorReviewStatus].some((status) => status === "unresolved");
}

function buildFundingEvidencePages(candidate = {}, sources = []) {
  const pages = [
    ...(Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : []),
    ...(Array.isArray(candidate.sourceExcerpts) ? candidate.sourceExcerpts : []),
    ...(Array.isArray(sources) ? sources : [])
  ].flatMap(toEvidencePage);
  const byUrl = new Map();
  for (const page of pages) {
    const key = normalizeUrl(page.url);
    if (!key) continue;
    const existing = byUrl.get(key);
    if (!existing || page.text.length > existing.text.length) byUrl.set(key, page);
  }
  return Array.from(byUrl.values());
}

function toEvidencePage(value = {}) {
  const data = value.data && typeof value.data === "object" ? value.data : {};
  const url = String(value.url || value.sourceUrl || value.path || data.url || data.sourceUrl || "").trim();
  const text = [
    value.text,
    value.rawText,
    value.rawMarkdown,
    value.parsedText,
    value.excerpt,
    data.text,
    data.rawText,
    data.rawMarkdown,
    data.parsedText,
    data.excerpt
  ].map((item) => String(item || "").trim()).filter(Boolean).join("\n\n");
  if (!url || text.length < 20) return [];
  return [{
    url,
    title: String(value.title || value.sourceTitle || data.title || data.sourceTitle || "").trim(),
    text
  }];
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

module.exports = {
  buildFundingEvidencePages,
  createUsCompanyFundingParticipantReviewService,
  needsParticipantReview,
  stabilizeFundingEventIds
};
