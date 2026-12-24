"use strict";

const { applyCompanyFundingFacts } = require("./company-funding-adapter.js");
const { createCompanyFundingService } = require("../shared-company/funding/company-funding-service.js");
const { Result } = require("../shared/result.js");
const { sourceUrlComparisonKey: normalizeUrl } = require("../shared/source-url-identity.js");

const MAX_EVIDENCE_PAGES = 6;
const MAX_EVIDENCE_PAGE_CHARS = 6000;
const EVIDENCE_CONTEXT_CHARS = 1100;
const companyFundingService = createCompanyFundingService({
  entityType: "公司",
  projectionKind: "company_funding_projection"
});

async function reviewCompanyFundingBeforePublication({
  entry = {},
  sources = [],
  qualityProfile = "",
  reviewCompanyFunding,
  context = {},
  now = () => new Date().toISOString(),
  fundingService = companyFundingService
} = {}) {
  if (entry.type !== "公司" || qualityProfile !== "financing_radar") return unchanged(entry, "not-financing-radar");
  const events = fundingService.build(entry).canonicalEvents;
  if (!events.length) return unchanged(entry, "no-funding-events");
  if (typeof reviewCompanyFunding !== "function") return unresolved(entry, events, "review-service-unavailable");
  const pages = collectFundingEvidencePages(sources, events);
  let review;
  try {
    review = await reviewCompanyFunding(entry, events, pages, context);
  } catch (error) {
    return unresolved(entry, events, error);
  }
  if (!review?.ok) return unresolved(entry, events, review?.error || "review-failed", review?.reviews);
  const reviews = Array.isArray(review.reviews) ? review.reviews : [];
  const unresolvedItems = reviews.filter((item) => item?.decision === "unresolved");
  if (reviews.length !== events.length || unresolvedItems.length) {
    return unresolved(entry, events, "funding-events-unresolved", reviews);
  }
  const reviewedEvents = reviews.filter((item) => item?.event).map((item) => item.event);
  const next = applyCompanyFundingFacts(clearLegacyFinancing(entry, reviewedEvents), {
    authoritativeEventsOnly: true,
    generatedAt: now()
  });
  return Result.ok({
    entry: {
      ...next,
      fundingParticipantReview: {
        status: "reviewed",
        source: "structured-ai",
        totalEvents: events.length,
        acceptedEvents: reviewedEvents.length,
        rejectedEvents: reviews.filter((item) => item?.decision === "reject").length,
        reviewedAt: review.checkpointReused ? review.checkpointReviewedAt || "" : now(),
        ...(review.checkpointReused ? { checkpointReused: true } : {})
      }
    },
    changed: true,
    status: "reviewed",
    ...(review.checkpointReused ? { checkpointReused: true } : {}),
    events,
    reviews
  });
}

function clearLegacyFinancing(entry, reviewedEvents) {
  const companyIntroData = { ...(entry.companyIntroData || {}) };
  delete companyIntroData.financing;
  return {
    ...entry,
    companyIntroData,
    fundingEvents: reviewedEvents,
    fundingClaims: [],
    fundingFactsVersion: 0,
    canonicalFundingEvents: [],
    fundingProjection: null
  };
}

function unresolved(entry, events, reason, reviews = []) {
  return Result.ok({
    entry: {
      ...entry,
      fundingParticipantReview: {
        status: "unresolved",
        source: "structured-ai",
        reason: String(reason?.message || reason || "funding-review-unresolved"),
        totalEvents: events.length,
        unresolvedEvents: Math.max(1, events.length - (reviews || []).filter((item) => item?.decision !== "unresolved").length)
      }
    },
    changed: true,
    status: "unresolved",
    events,
    reviews: reviews || []
  });
}

function unchanged(entry, reason) {
  return Result.ok({ entry, changed: false, status: "skipped", reason, events: [], reviews: [] });
}

function collectFundingEvidencePages(sources = [], events = []) {
  const eventUrls = new Set((events || []).flatMap((event) => [
    event.sourceUrl,
    ...(event.sourceRefs || []).map((ref) => ref?.url)
  ]).map(normalizeUrl).filter(Boolean));
  return dedupeEvidencePages((sources || []).flatMap(sourceEvidencePages))
    .map((page, index) => ({ page, index, eventLinked: eventUrls.has(normalizeUrl(page.url)) }))
    .sort((left, right) => Number(right.eventLinked) - Number(left.eventLinked) || left.index - right.index)
    .slice(0, MAX_EVIDENCE_PAGES)
    .map((item) => item.page);
}

function sourceEvidencePages(source = {}) {
  const pages = [
    ...(Array.isArray(source.publicPages) ? source.publicPages : []),
    ...(Array.isArray(source.data?.publicPages) ? source.data.publicPages : [])
  ].flatMap((page) => buildEvidencePage(page, source.title || source.sourceTitle || ""));
  return [
    ...pages,
    ...buildEvidencePage({
      ...source,
      url: source.url || source.sourceUrl || source.sourcePath || source.originalPath || ""
    }, source.title || source.sourceTitle || "")
  ];
}

function buildEvidencePage(value = {}, fallbackTitle = "") {
  const url = String(value.url || value.sourceUrl || value.sourcePath || "").trim();
  const text = [
    value.publishedAt,
    value.rawMarkdown,
    value.rawText,
    value.parsedText,
    value.text,
    value.content,
    value.data?.rawMarkdown,
    value.data?.rawText,
    value.data?.parsedText,
    value.data?.text
  ].map((item) => String(item || "").trim()).filter(Boolean).join("\n\n");
  if (!normalizeUrl(url) || text.length < 20) return [];
  return [{
    url,
    title: value.title || value.sourceTitle || fallbackTitle || "",
    text: compactFundingEvidenceText(text)
  }];
}

function compactFundingEvidenceText(value = "") {
  const text = String(value || "").trim();
  if (text.length <= MAX_EVIDENCE_PAGE_CHARS) return text;
  const matches = Array.from(text.matchAll(/融资|投资方|领投|跟投|参投|增资|股东|估值|[A-J](?:\+{0,2})?轮|Pre[-\s]?[A-J]|天使轮|种子轮/gi));
  if (!matches.length) return text.slice(0, MAX_EVIDENCE_PAGE_CHARS);
  const windows = [];
  for (const match of matches) {
    const start = Math.max(0, Number(match.index || 0) - EVIDENCE_CONTEXT_CHARS);
    const end = Math.min(text.length, Number(match.index || 0) + String(match[0] || "").length + EVIDENCE_CONTEXT_CHARS);
    const previous = windows[windows.length - 1];
    if (previous && start <= previous.end + 200) previous.end = Math.max(previous.end, end);
    else windows.push({ start, end });
  }
  let compact = "";
  for (const window of windows) {
    const chunk = text.slice(window.start, window.end).trim();
    const separator = compact ? "\n…\n" : "";
    if (compact.length + separator.length + chunk.length > MAX_EVIDENCE_PAGE_CHARS) {
      compact += `${separator}${chunk.slice(0, Math.max(0, MAX_EVIDENCE_PAGE_CHARS - compact.length - separator.length))}`;
      break;
    }
    compact += `${separator}${chunk}`;
  }
  return compact.slice(0, MAX_EVIDENCE_PAGE_CHARS);
}

function dedupeEvidencePages(pages = []) {
  const byUrl = new Map();
  for (const page of pages) {
    const key = normalizeUrl(page.url);
    if (!key) continue;
    const existing = byUrl.get(key);
    if (!existing || page.text.length > existing.text.length) byUrl.set(key, page);
  }
  return Array.from(byUrl.values());
}

module.exports = {
  collectFundingEvidencePages,
  compactFundingEvidenceText,
  reviewCompanyFundingBeforePublication
};
