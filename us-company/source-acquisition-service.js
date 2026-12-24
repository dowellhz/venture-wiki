"use strict";

const { createHash } = require("node:crypto");
const { sourceUrlComparisonKey } = require("../shared/source-url-identity.js");

const SOURCE_ACQUISITION_SCHEMA_VERSION = 1;

function createUsCompanySourceAcquisitionService({
  sourceProcessingService = null,
  now = () => new Date().toISOString(),
  logger = null
} = {}) {
  function createDiscoveryHook(candidate = {}, previousHook = null) {
    return async function recordDiscoveredPages(pages = []) {
      if (typeof previousHook === "function") await previousHook(pages);
      const attempts = buildDiscoveredAttempts(candidate, pages, now());
      await recordAttempts(candidate.id, attempts);
    };
  }

  async function recordFinal(candidate = {}) {
    await recordAttempts(candidate.id, candidate.sourceAcquisition?.attempts || []);
  }

  async function recordAttempts(candidateId, attempts = []) {
    if (!candidateId || !sourceProcessingService?.recordAttempts) return;
    try {
      const result = await sourceProcessingService.recordAttempts(
        { ownerType: "us_company", ownerId: candidateId },
        attempts.map(toProcessingAttempt)
      );
      if (result?.ok === false) {
        logger?.warn?.("US radar source processing recording failed", {
          candidateId,
          error: result.error
        });
      }
    } catch (error) {
      logger?.warn?.("US radar source processing recording failed", {
        candidateId,
        error: error?.message || String(error)
      });
    }
  }

  return { createDiscoveryHook, recordFinal };
}

function buildSourceAcquisitionSnapshot(candidate = {}, pages = [], classifications = [], evaluatedAt = "") {
  const classificationByUrl = new Map((Array.isArray(classifications) ? classifications : [])
    .map((item) => [normalizeUrl(item?.url), item])
    .filter(([url]) => url));
  const currentAttempts = (Array.isArray(pages) ? pages : [])
    .map((page) => buildFinalAttempt(candidate, page, classificationByUrl.get(normalizeUrl(page?.url)), evaluatedAt))
    .filter((item) => item.url);
  const attempts = mergeAttempts(candidate.sourceAcquisition?.attempts, currentAttempts);
  const current = new Set(currentAttempts.map((item) => normalizeUrl(item.url)));
  const currentAttemptList = attempts.filter((item) => current.has(normalizeUrl(item.url)));
  const fetched = currentAttemptList.filter((item) => item.fetchStatus === "fetched").length;
  const fetchBlocked = currentAttemptList.filter((item) => item.status === "fetch_blocked").length;
  const fetchPending = currentAttemptList.filter((item) => item.status === "fetch_pending").length;
  const identityRejected = currentAttemptList.filter((item) => item.status === "identity_rejected").length;
  const evidenceAccepted = currentAttemptList.filter((item) => item.status === "evidence_accepted").length;
  const evidenceAttemptCompleted = fetched >= 2;
  return {
    schemaVersion: SOURCE_ACQUISITION_SCHEMA_VERSION,
    attempts,
    discovered: currentAttemptList.length,
    fetched,
    fetchBlocked,
    fetchPending,
    identityRejected,
    evidenceAccepted,
    infrastructureBlocked: currentAttemptList.some((item) => item.infrastructureFailure),
    evidenceAttemptCompleted,
    evaluatedAt
  };
}

function buildDiscoveredAttempts(candidate = {}, pages = [], discoveredAt = "") {
  return (Array.isArray(pages) ? pages : [])
    .map((page) => ({
      id: stableAttemptId(candidate.id, page?.url),
      url: String(page?.url || "").trim(),
      title: cleanText(page?.title),
      query: cleanText(page?.query),
      queryKey: cleanText(page?.queryKey),
      status: "fetch_pending",
      fetchStatus: "pending",
      evaluationStatus: "pending",
      adoptionStatus: "not_adopted",
      error: "",
      infrastructureFailure: false,
      discoveredAt,
      updatedAt: discoveredAt
    }))
    .filter((item) => item.url);
}

function buildFinalAttempt(candidate = {}, page = {}, classification = {}, evaluatedAt = "") {
  const url = String(page.url || "").trim();
  const hasBody = Boolean(String(page.rawText || page.rawMarkdown || "").trim());
  const identityDecision = classification?.entityRelevance?.decision || "";
  const blocked = Boolean(classification?.blocked);
  let status = "fetch_pending";
  let evaluationStatus = "pending";
  let adoptionStatus = "not_adopted";
  if (!hasBody && (page.fetchStatus === "failed" || page.fetchBlocked || page.fetchError)) {
    status = "fetch_blocked";
  } else if (hasBody && identityDecision === "rejected") {
    status = "identity_rejected";
    evaluationStatus = "rejected";
  } else if (hasBody && classification?.relevant === true && !blocked) {
    status = "evidence_accepted";
    evaluationStatus = "supporting";
    adoptionStatus = "adopted";
  } else if (hasBody) {
    status = "fetched";
  }
  return {
    id: stableAttemptId(candidate.id, url),
    url,
    title: cleanText(page.title),
    query: cleanText(page.query),
    queryKey: cleanText(page.queryKey),
    status,
    fetchStatus: hasBody ? "fetched" : (status === "fetch_blocked" ? "failed" : "pending"),
    evaluationStatus,
    adoptionStatus,
    error: cleanText(page.fetchError || classification?.entityRelevance?.reason),
    errorCode: cleanText(page.fetchErrorCode),
    infrastructureFailure: Boolean(page.infrastructureFailure),
    attemptedAt: cleanText(page.attemptedAt || page.crawledAt || evaluatedAt),
    updatedAt: evaluatedAt
  };
}

function mergeAttempts(previous = [], current = []) {
  const byUrl = new Map();
  for (const attempt of [...(Array.isArray(previous) ? previous : []), ...current]) {
    const key = normalizeUrl(attempt?.url);
    if (!key) continue;
    byUrl.set(key, { ...(byUrl.get(key) || {}), ...attempt });
  }
  return Array.from(byUrl.values()).slice(-30);
}

function toProcessingAttempt(attempt = {}) {
  const status = {
    evidence_accepted: "accepted",
    identity_rejected: "rejected",
    fetch_blocked: "failed",
    fetched: "fetched",
    fetch_pending: "pending"
  }[attempt.status] || "pending";
  return {
    id: attempt.id,
    url: attempt.url,
    status,
    fetchStatus: attempt.fetchStatus,
    evaluationStatus: attempt.evaluationStatus,
    adoptionStatus: attempt.adoptionStatus,
    error: attempt.error || attempt.errorCode || "",
    updatedAt: attempt.updatedAt
  };
}

function stableAttemptId(candidateId = "", url = "") {
  const digest = createHash("sha256")
    .update(`${String(candidateId || "").trim()}|${normalizeUrl(url)}`)
    .digest("hex")
    .slice(0, 32);
  return `us_radar_source_${digest}`;
}

function normalizeUrl(value = "") {
  return sourceUrlComparisonKey(value);
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  SOURCE_ACQUISITION_SCHEMA_VERSION,
  buildDiscoveredAttempts,
  buildSourceAcquisitionSnapshot,
  createUsCompanySourceAcquisitionService,
  stableAttemptId,
  toProcessingAttempt
};
