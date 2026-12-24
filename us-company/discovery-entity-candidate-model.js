"use strict";

const crypto = require("node:crypto");
const { normalizeUsCompanyLookupName } = require("./name-utils.js");
const { buildDiscoveryEventKey, normalizeDiscoveryUrl } = require("./discovery-event-model.js");

function createDiscoveryEntityCandidate(input = {}, { now = () => new Date().toISOString(), id = defaultId } = {}) {
  const canonicalName = cleanName(input.canonicalName || input.nameEn || input.companyName);
  const websiteDomain = normalizeDomain(input.website || input.domain);
  const observedAt = normalizeDate(input.lastSeenAt || input.discoveredAt || now());
  const eventKey = input.eventKey || buildDiscoveryEventKey({
    normalizedUrl: normalizeDiscoveryUrl(input.sourceUrl),
    sourceTitle: input.sourceTitle,
    sourcePublishedAt: input.sourcePublishedAt
  });
  return {
    id: input.id || id("us_company_entity_candidate"),
    entityKey: input.entityKey || buildEntityKey({ canonicalName, websiteDomain }),
    status: normalizeEntityStatus(input.status),
    canonicalName,
    websiteDomain,
    aliases: uniqueStrings([canonicalName, ...(input.aliases || [])]),
    eventKeys: uniqueStrings([eventKey]),
    sourceUrls: uniqueStrings([input.sourceUrl, ...(input.sourceUrls || [])]),
    firstSeenAt: normalizeDate(input.firstSeenAt || observedAt),
    lastSeenAt: observedAt,
    observationCount: Math.max(1, Number(input.observationCount || 1)),
    resolution: input.resolution && typeof input.resolution === "object" ? input.resolution : null
  };
}

function normalizeEntityStatus(value) {
  return ["unresolved", "new_entity", "linked_existing", "ambiguous", "rejected"].includes(value)
    ? value
    : "unresolved";
}

function buildEntityKey({ canonicalName = "", websiteDomain = "" } = {}) {
  const identity = websiteDomain
    ? `domain:${normalizeDomain(websiteDomain)}`
    : `name:${normalizeUsCompanyLookupName(canonicalName)}`;
  if (identity.endsWith(":")) return "";
  return crypto.createHash("sha256").update(identity).digest("hex");
}

function normalizeDomain(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function cleanName(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function uniqueStrings(values) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

function normalizeDate(value) {
  const timestamp = Date.parse(String(value || ""));
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : new Date().toISOString();
}

function defaultId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = {
  buildEntityKey,
  createDiscoveryEntityCandidate,
  normalizeDomain
};
