"use strict";

const crypto = require("node:crypto");

const DISCOVERY_EVENT_STATUSES = new Set([
  "discovered",
  "extracting",
  "extracted",
  "entity_resolved",
  "rejected",
  "failed"
]);

const DISCOVERY_EVENT_TRANSITIONS = Object.freeze({
  discovered: new Set(["extracting"]),
  extracting: new Set(["extracted", "rejected", "failed"]),
  extracted: new Set(["entity_resolved", "rejected", "failed"]),
  entity_resolved: new Set(),
  rejected: new Set(),
  failed: new Set(["extracting"])
});

function createDiscoveryEvent(input = {}, { now = () => new Date().toISOString(), id = defaultId } = {}) {
  const seenAt = normalizeIsoDate(input.lastSeenAt || input.discoveredAt || now());
  const normalizedUrl = normalizeDiscoveryUrl(input.normalizedUrl || input.sourceUrl);
  const sourceTitle = normalizeText(input.sourceTitle);
  const sourcePublishedAt = normalizeIsoDate(input.sourcePublishedAt, "");
  const eventKey = normalizeText(input.eventKey) || buildDiscoveryEventKey({
    normalizedUrl,
    sourceTitle,
    sourcePublishedAt
  });
  return {
    id: normalizeText(input.id) || id("us_company_discovery_event"),
    eventKey,
    status: normalizeStatus(input.status),
    companyName: normalizeText(input.companyName || input.nameEn),
    sourceUrl: normalizeText(input.sourceUrl),
    normalizedUrl,
    sourceTitle,
    sourcePublishedAt,
    sourceId: normalizeText(input.sourceId || input.discoverySourceId),
    queryKey: normalizeText(input.queryKey),
    query: normalizeText(input.query),
    firstSeenAt: normalizeIsoDate(input.firstSeenAt || seenAt),
    lastSeenAt: seenAt,
    occurrenceCount: Math.max(1, Number(input.occurrenceCount || 1)),
    extraction: input.extraction && typeof input.extraction === "object" ? input.extraction : null,
    evidence: Array.isArray(input.evidence) ? input.evidence : []
  };
}

function mergeDiscoveryEvent(existing = {}, observed = {}, options = {}) {
  const next = createDiscoveryEvent(observed, options);
  if (!existing?.id) return next;
  return {
    ...existing,
    ...next,
    id: existing.id,
    eventKey: existing.eventKey || next.eventKey,
    firstSeenAt: existing.firstSeenAt || next.firstSeenAt,
    occurrenceCount: Math.max(1, Number(existing.occurrenceCount || 1)) + 1,
    extraction: next.extraction || existing.extraction || null,
    evidence: dedupeEvidence([...(existing.evidence || []), ...(next.evidence || [])])
  };
}

function buildDiscoveryEventKey({ normalizedUrl = "", sourceTitle = "", sourcePublishedAt = "" } = {}) {
  const identity = normalizedUrl || [
    normalizeText(sourceTitle).toLowerCase(),
    normalizeIsoDate(sourcePublishedAt, "").slice(0, 10)
  ].filter(Boolean).join("|");
  if (!identity) return "";
  return crypto.createHash("sha256").update(identity).digest("hex");
}

function normalizeDiscoveryUrl(value = "") {
  const raw = normalizeText(value);
  if (!raw) return "";
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of Array.from(url.searchParams.keys())) {
      if (/^(utm_|fbclid$|gclid$|wm$|spm$|ref$)/i.test(key)) url.searchParams.delete(key);
    }
    url.hostname = url.hostname.toLowerCase();
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.toString();
  } catch {
    return raw;
  }
}

function normalizeStatus(value = "") {
  const status = normalizeText(value) || "discovered";
  return DISCOVERY_EVENT_STATUSES.has(status) ? status : "discovered";
}

function transitionDiscoveryEvent(event = {}, nextStatus, patch = {}) {
  const currentStatus = normalizeStatus(event.status);
  const normalizedNextStatus = normalizeStatus(nextStatus);
  if (!DISCOVERY_EVENT_TRANSITIONS[currentStatus]?.has(normalizedNextStatus)) {
    throw new Error(`非法发现事件状态迁移：${currentStatus} -> ${normalizedNextStatus}`);
  }
  return {
    ...event,
    ...patch,
    status: normalizedNextStatus
  };
}

function normalizeIsoDate(value, fallback = null) {
  const timestamp = Date.parse(String(value || ""));
  if (Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  return fallback;
}

function dedupeEvidence(items = []) {
  const seen = new Set();
  return items.filter((item) => {
    const key = JSON.stringify([item?.sourceUrl || "", item?.quote || "", item?.field || ""]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function defaultId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = {
  DISCOVERY_EVENT_STATUSES,
  buildDiscoveryEventKey,
  createDiscoveryEvent,
  mergeDiscoveryEvent,
  normalizeDiscoveryUrl,
  transitionDiscoveryEvent
};
