"use strict";
const { buildFinancingRoutingEvidenceTrace } = require("./financing-routing-evidence-trace.js");
const { MAX_CANDIDATE_SEMANTIC_SOURCE_CHARS } = require("./financing-discovery-prompts.js");

const { DRAFT_STATES, createDraftStateMachine } = require("../entry/public.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  SEMANTIC_OVERSEAS_ARCHIVE_REASON,
  archiveOverseasCandidate,
  isGroundedDomesticCandidate,
  shouldArchiveAsOverseas
} = require("./financing-candidate-library-routing-service.js");

const LOCATION_LABELS = Object.freeze(["总部地址", "总部所在地", "注册地", "所在国家或地区", "国家或地区"]);

function createFinancingPostGenerationRoutingService({
  normalizeCandidate,
  readDraftById,
  readSourcesByIds,
  writeDraftRecord,
  persistCandidate,
  appendAuditEvent,
  now = () => new Date()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function saveCandidate(previous, next) {
    const saved = await persistCandidate(previous, next);
    if (saved === false || saved?.ok === false) throw new Error(saved?.error || "Routing checkpoint persistence failed");
  }

  async function routeRetainedDraftCandidate(candidate = {}, { draftId = "", jobId = "" } = {}, config = {}) {
    if (!draftId || typeof readDraftById !== "function" || typeof normalizeCandidate !== "function") {
      return { routed: false, reason: "routing-capability-unavailable" };
    }
    const draft = await readDraftById(draftId);
    if (!draft) return { routed: false, reason: "draft-not-found" };
    const locationEvidence = collectStructuredLocationEvidence(draft);
    const sources = typeof readSourcesByIds === "function"
      ? await readSourcesByIds(draft.sourceIds || [])
      : [];
    const verifiedSourceText = collectVerifiableSourceEvidence(candidate, sources, locationEvidence);
    if (!verifiedSourceText) {
      const reason = locationEvidence.length ? "source-evidence-missing" : "structured-location-missing";
      const trace = buildFinancingRoutingEvidenceTrace({ candidate, sources, locationEvidence, now: toTimestamp(now()) });
      return retainObservation(candidate, draft, { ...trace, attempts: 0, status: "insufficient_evidence",
        reason, nextAction: "supplement_entity_evidence" }, reason);
    }

    const trace = buildFinancingRoutingEvidenceTrace({ candidate, sources, sourceText: verifiedSourceText,
      locationEvidence, now: toTimestamp(now()) });
    if (isReusableGroundedDomesticRouting(candidate, verifiedSourceText, config)) {
      const restored = {
        ...candidate,
        entityRoutingReview: {
          ...trace,
          attempts: Math.min(trace.attempts, trace.maxAttempts),
          status: "evaluated",
          result: candidate.entityRouting,
          nextAction: "apply_routing"
        },
        autoIngestDraftId: draftId,
        autoIngestJobId: jobId
      };
      await saveCandidate(candidate, restored);
      await audit.record("financing.radar.candidate.reused_domestic_routing_after_generation", {
        actor: "融资雷达后台",
        candidateId: candidate.id || "",
        companyName: candidate.companyName || "",
        draftId,
        jobId,
        countryOrRegion: candidate.entityRouting?.countryOrRegion || "",
        evidenceQuote: candidate.entityRouting?.evidenceQuote || "",
        confidence: Number(candidate.entityRouting?.confidence || 0)
      });
      return { routed: false, disposition: "domestic", candidate: restored, draft };
    }
    if (trace.attempts > trace.maxAttempts) return retainObservation(candidate, draft, {
      ...trace, attempts: trace.maxAttempts, status: "budget_exhausted", nextAction: "supplement_entity_evidence"
    }, "entity-routing-budget-exhausted");
    if (typeof persistCandidate !== "function") return { routed: false, disposition: "unknown", reason: "routing-persistence-unavailable", draft };
    try {
      const pending = { ...candidate, entityRoutingReview: trace, autoIngestDraftId: draftId };
      await saveCandidate(candidate, pending);
      const normalized = await normalizeCandidate({
        ...candidate,
        sourceText: verifiedSourceText,
        routingEvidenceHint: locationEvidence.join("；")
      }, config);
      normalized.sourceText = candidate.sourceText || "";
      normalized.entityRoutingReview = { ...trace, status: "evaluated", result: normalized.entityRouting || {},
        nextAction: normalized.entityRouting?.status === "grounded" ? "apply_routing" : "supplement_entity_evidence" };
      if (isGroundedDomesticCandidate(normalized, config)) {
        if (typeof persistCandidate === "function") {
          await saveCandidate(candidate, {
            ...normalized,
            autoIngestDraftId: draftId,
            autoIngestJobId: jobId
          });
        }
        await audit.record("financing.radar.candidate.routed_domestic_after_generation", {
          actor: "融资雷达后台",
          candidateId: candidate.id || "",
          companyName: candidate.companyName || "",
          draftId,
          jobId,
          countryOrRegion: normalized.entityRouting?.countryOrRegion || "",
          evidenceQuote: normalized.entityRouting?.evidenceQuote || "",
          confidence: Number(normalized.entityRouting?.confidence || 0)
        });
        return { routed: false, disposition: "domestic", candidate: normalized, draft };
      }
      if (!shouldArchiveAsOverseas(normalized, config)) {
        await saveCandidate(candidate, normalized);
        return {
          routed: false,
          disposition: "unknown",
          reason: "entity-routing-evidence-insufficient",
          candidate: normalized,
          draft
        };
      }
      if (typeof persistCandidate !== "function" || typeof writeDraftRecord !== "function") {
        return { routed: false, reason: "routing-persistence-unavailable" };
      }
      const timestamp = toTimestamp(now());
      const archivedDraft = archiveRetainedDraft(draft, timestamp);
      if (!archivedDraft.ok) return { routed: false, reason: archivedDraft.error };
      if (archivedDraft.changed) {
        const write = await writeDraftRecord(archivedDraft.draft);
        if (write?.ok === false) return { routed: false, reason: write.error || "海外主体草稿归档失败" };
      }
      const archivedCandidate = {
        ...archiveOverseasCandidate(normalized, timestamp),
        autoIngestDraftId: draftId
      };
      await saveCandidate(candidate, archivedCandidate);
      await audit.record("financing.radar.candidate.routed_overseas_after_generation", {
        actor: "融资雷达后台",
        candidateId: candidate.id || "",
        companyName: candidate.companyName || "",
        sourceUrl: candidate.sourceUrl || "",
        draftId,
        jobId,
        countryOrRegion: normalized.entityRouting?.countryOrRegion || "",
        evidenceQuote: normalized.entityRouting?.evidenceQuote || "",
        confidence: Number(normalized.entityRouting?.confidence || 0),
        draftRetained: true
      });
      return { routed: true, disposition: "overseas", candidate: archivedCandidate, draft: archivedDraft.draft };
    } catch (error) {
      await audit.record("financing.radar.candidate.post_generation_routing_failed", {
        actor: "融资雷达后台",
        candidateId: candidate.id || "",
        companyName: candidate.companyName || "",
        draftId,
        jobId,
        reason: error?.message || String(error)
      });
      return {
        routed: false,
        disposition: "unknown",
        reason: error?.message || String(error),
        draft
      };
    }
  }

  async function retainObservation(candidate, draft, trace, reason) {
    if (typeof persistCandidate === "function") {
      try { await saveCandidate(candidate, { ...candidate, entityRoutingReview: trace, autoIngestDraftId: draft.id }); }
      catch (error) { return { routed: false, disposition: "unknown", reason: error.message, draft }; }
    }
    return { routed: false, disposition: "unknown", reason, draft };
  }

  return { routeRetainedDraftCandidate };
}

function isReusableGroundedDomesticRouting(candidate, verifiedSourceText, config) {
  if (!isGroundedDomesticCandidate(candidate, config)) return false;
  const quote = String(candidate.entityRouting?.evidenceQuote || "").trim();
  return Boolean(quote && String(verifiedSourceText || "").includes(quote));
}

function collectStructuredLocationEvidence(draft = {}) {
  const values = [];
  const basicInfo = draft.companyIntroData?.basicInfo;
  const identity = draft.companyIdentity;
  collectLocationObject(values, basicInfo);
  collectLocationObject(values, identity);
  for (const text of collectDraftTexts(draft)) collectLabeledLocationLines(values, text);
  return Array.from(new Set(values)).slice(0, 8);
}

function collectLocationObject(values, object) {
  if (!object || typeof object !== "object") return;
  for (const [key, value] of Object.entries(object)) {
    const label = LOCATION_LABELS.find((item) => item === String(key).trim());
    const text = String(value || "").trim();
    if (label && text) values.push(`${label}：${text}`);
  }
  for (const [key, label] of [
    ["headquarters", "总部地址"],
    ["countryOrRegion", "所在国家或地区"],
    ["country", "国家或地区"]
  ]) {
    const text = String(object[key] || "").trim();
    if (text) values.push(`${label}：${text}`);
  }
}

function collectDraftTexts(draft) {
  const sectionValues = Object.values(draft.sections && typeof draft.sections === "object" ? draft.sections : {});
  return [draft.companyIntro, draft.summary, ...sectionValues]
    .filter((value) => typeof value === "string" && value.trim());
}

function collectLabeledLocationLines(values, text) {
  for (const rawLine of String(text || "").split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*•]\s*/, "");
    for (const label of LOCATION_LABELS) {
      const fullWidthPrefix = `${label}：`;
      const asciiPrefix = `${label}:`;
      if (line.startsWith(fullWidthPrefix) && line.slice(fullWidthPrefix.length).trim()) {
        values.push(`${label}：${line.slice(fullWidthPrefix.length).trim()}`);
      } else if (line.startsWith(asciiPrefix) && line.slice(asciiPrefix.length).trim()) {
        values.push(`${label}：${line.slice(asciiPrefix.length).trim()}`);
      }
    }
  }
}

function collectVerifiableSourceEvidence(candidate, sources, locationEvidence) {
  const chunks = [];
  if (candidate.sourceText && candidate.sourceUrl) {
    chunks.push(`[来源：${candidate.sourceUrl}]\n${candidate.sourceText}`);
  }
  for (const source of Array.isArray(sources) ? sources : []) {
    const sourceUrl = source.url || source.sourceUrl || source.path || "已归档来源";
    for (const text of sourceTextValues(source)) {
      chunks.push(`[来源：${sourceUrl}]\n${text}`);
    }
    const pages = [source.publicPages, source.data?.publicPages].filter(Array.isArray).flat();
    for (const page of pages) {
      const pageUrl = page?.url || page?.canonicalUrl;
      if (!pageUrl || page.entityRelevant === false) continue;
      for (const text of sourceTextValues(page)) {
        chunks.push(`[来源：${pageUrl}]\n${text}`);
      }
    }
  }
  const locationValues = locationEvidence
    .map((item) => String(item).split("：").slice(1).join("：").trim())
    .filter(Boolean);
  return Array.from(new Set(chunks))
    .sort((left, right) => locationMatchScore(right, locationValues) - locationMatchScore(left, locationValues))
    .map((text) => prioritizeSourceExcerpt(text, locationValues))
    .join("\n\n")
    .slice(0, MAX_CANDIDATE_SEMANTIC_SOURCE_CHARS);
}

function sourceTextValues(source = {}) {
  const direct = [
    source.parsedText,
    source.text,
    source.rawText,
    source.rawMarkdown,
    source.extractedMarkdown,
    source.summary,
    source.data?.parsedText,
    source.data?.text,
    source.data?.rawText,
    source.data?.rawMarkdown,
    source.data?.extractedMarkdown,
    source.data?.summary
  ];
  return direct
    .map((value) => String(value || "").trim())
    .filter((value) => value.length >= 20);
}

function locationMatchScore(text, locationValues) {
  const normalized = String(text || "").toLowerCase().replace(/\s/g, "");
  return locationValues.reduce((score, value) => (
    normalized.includes(String(value).toLowerCase().replace(/\s/g, "")) ? score + 1 : score
  ), 0);
}

function prioritizeSourceExcerpt(text, locationValues) {
  const value = String(text || "");
  const lower = value.toLowerCase();
  const indexes = locationValues
    .map((item) => lower.indexOf(String(item).toLowerCase()))
    .filter((index) => index >= 0);
  if (!indexes.length) return value;
  const matchAt = Math.min(...indexes);
  return value.slice(Math.max(0, matchAt - 500), matchAt + 1900);
}

function archiveRetainedDraft(draft, timestamp) {
  if (draft.lifecycleStatus === DRAFT_STATES.ARCHIVED) {
    return { ok: true, changed: false, draft };
  }
  const archived = {
    ...draft,
    archivedAt: timestamp,
    archiveReason: SEMANTIC_OVERSEAS_ARCHIVE_REASON
  };
  const transition = createDraftStateMachine(archived, { now: () => timestamp, writeStatus: true })
    .transition(DRAFT_STATES.ARCHIVED);
  if (!transition.ok) return { ok: false, error: transition.error };
  return { ok: true, changed: true, draft: archived };
}

function toTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

module.exports = {
  collectVerifiableSourceEvidence,
  collectStructuredLocationEvidence,
  createFinancingPostGenerationRoutingService
};
