"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const SEMANTIC_OVERSEAS_ARCHIVE_REASON = "semantic-overseas-company";
const DEFAULT_MIN_CONFIDENCE = 0.85;

function createFinancingCandidateLibraryRoutingService({
  persistCandidate,
  appendAuditEvent,
  now = () => new Date()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function routeCandidates(state = {}, config = {}) {
    const candidates = Array.isArray(state.financingRadar?.candidates)
      ? state.financingRadar.candidates
      : [];
    const timestamp = toTimestamp(now());
    const routed = [];
    const nextCandidates = candidates.map((candidate) => {
      if (!shouldArchiveAsOverseas(candidate, config)) return candidate;
      const archived = archiveOverseasCandidate(candidate, timestamp);
      routed.push({ candidate, archived });
      return archived;
    });
    if (!routed.length) return state;
    if (typeof persistCandidate !== "function") {
      throw new Error("融资候选主体路由持久化能力不可用");
    }

    const financingRadar = {
      ...(state.financingRadar || {}),
      candidates: nextCandidates,
      updatedAt: timestamp
    };
    for (const { candidate, archived } of routed) {
      await persistCandidate(candidate, archived);
      await audit.record("financing.radar.candidate.routed_overseas", {
        actor: "融资雷达后台",
        candidateId: candidate.id || "",
        companyName: candidate.companyName || "",
        sourceUrl: candidate.sourceUrl || "",
        countryOrRegion: candidate.entityRouting?.countryOrRegion || "",
        evidenceQuote: candidate.entityRouting?.evidenceQuote || "",
        confidence: Number(candidate.entityRouting?.confidence || 0)
      });
    }
    return { ...state, financingRadar };
  }

  return { routeCandidates };
}

function shouldArchiveAsOverseas(candidate = {}, config = {}) {
  if (candidate.status === "已归档" || candidate.archivedAt || candidate.entryId || candidate.autoIngestEntryId) return false;
  if (candidate.semanticNormalization?.status !== "confirmed") return false;
  const routing = candidate.entityRouting || {};
  const minConfidence = positiveNumber(config.aiEntityRoutingMinConfidence, DEFAULT_MIN_CONFIDENCE);
  return routing.status === "grounded"
    && routing.targetLibrary === "overseas"
    && Boolean(String(routing.countryOrRegion || "").trim())
    && Boolean(String(routing.evidenceQuote || "").trim())
    && Number(routing.confidence || 0) >= minConfidence;
}

function isGroundedDomesticCandidate(candidate = {}, config = {}) {
  if (candidate.semanticNormalization?.status !== "confirmed") return false;
  const routing = candidate.entityRouting || {};
  const minConfidence = positiveNumber(config.aiEntityRoutingMinConfidence, DEFAULT_MIN_CONFIDENCE);
  return routing.status === "grounded"
    && routing.targetLibrary === "domestic"
    && Boolean(String(routing.countryOrRegion || "").trim())
    && Boolean(String(routing.evidenceQuote || "").trim())
    && Number(routing.confidence || 0) >= minConfidence;
}

function archiveOverseasCandidate(candidate, timestamp) {
  const countryOrRegion = candidate.entityRouting?.countryOrRegion || "海外";
  return {
    ...candidate,
    status: "已归档",
    archivedAt: timestamp,
    archiveReason: SEMANTIC_OVERSEAS_ARCHIVE_REASON,
    autoIngestStatus: "suppressed",
    autoIngestDisposition: SEMANTIC_OVERSEAS_ARCHIVE_REASON,
    autoIngestFailureCategory: "",
    autoIngestAt: timestamp,
    autoIngestJobId: "",
    autoIngestNextRetryAt: "",
    autoIngestError: `原文明确表明融资主体属于${countryOrRegion}，已从国内雷达归档。`,
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, {
      updatedAt: timestamp,
      blockingCode: SEMANTIC_OVERSEAS_ARCHIVE_REASON
    })
  };
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function toTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

module.exports = {
  DEFAULT_MIN_CONFIDENCE,
  SEMANTIC_OVERSEAS_ARCHIVE_REASON,
  archiveOverseasCandidate,
  createFinancingCandidateLibraryRoutingService,
  isGroundedDomesticCandidate,
  shouldArchiveAsOverseas
};
