"use strict";

const crypto = require("node:crypto");

const INVESTOR_ENTITY_TYPES = new Set(["organization", "person", "unknown"]);
const FUNDING_PARTICIPANT_ROLES = new Set([
  "equity_investor",
  "debt_provider",
  "other"
]);
const FUNDING_PARTICIPANT_STATUSES = new Set([
  "accepted",
  "pending",
  "rejected",
  "conflicted"
]);

function normalizeInvestorEntities(value, options = {}) {
  const items = Array.isArray(value) ? value : String(value || "").split(/\s*[,;、，]\s*/);
  const cleanName = options.cleanName || cleanText;
  const cleanRole = options.cleanRole || cleanText;
  const limit = Math.max(1, Number(options.limit || 20));
  const seen = new Set();
  const entities = [];
  for (const item of items) {
    const raw = item && typeof item === "object" ? item : { name: item };
    const name = cleanName(raw.name);
    const normalizedName = normalizeInvestorName(name);
    if (!name || !normalizedName || seen.has(normalizedName)) continue;
    seen.add(normalizedName);
    entities.push({
      id: raw.id ? String(raw.id) : `investor_${stableHash(normalizedName)}`,
      name,
      normalizedName,
      entityType: normalizeInvestorEntityType(raw.entityType || raw.type),
      role: cleanRole(raw.role),
      financingRole: normalizeFundingParticipantRole(
        raw.financingRole || raw.fundingRole || raw.participantRole || options.financingRole
      ),
      status: normalizeFundingParticipantStatus(raw.status || options.status),
      confidence: normalizeConfidence(raw.confidence),
      evidenceText: cleanText(raw.evidenceText || raw.evidenceQuote),
      sourceRefs: normalizeParticipantSourceRefs(raw.sourceRefs)
    });
    if (entities.length >= limit) break;
  }
  return entities;
}

function normalizeInvestorEntityType(value = "") {
  const type = String(value || "").trim().toLowerCase();
  if (INVESTOR_ENTITY_TYPES.has(type)) return type;
  if (["company", "corporate", "fund", "institution", "institutional", "vc"].includes(type)) return "organization";
  if (["individual", "angel", "angel_investor"].includes(type)) return "person";
  return "unknown";
}

function normalizeFundingParticipantRole(value = "") {
  const role = String(value || "").trim().toLowerCase();
  if (FUNDING_PARTICIPANT_ROLES.has(role)) return role;
  if (["equity", "investor", "lead", "participant", "shareholder"].includes(role)) return "equity_investor";
  if (["debt", "lender", "loan_provider", "creditor"].includes(role)) return "debt_provider";
  return "";
}

function normalizeFundingParticipantStatus(value = "") {
  const status = String(value || "").trim().toLowerCase();
  return FUNDING_PARTICIPANT_STATUSES.has(status) ? status : "";
}

function normalizeInvestorName(value = "") {
  return String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function normalizeConfidence(value) {
  if (value === "" || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : null;
}

function normalizeParticipantSourceRefs(value) {
  return (Array.isArray(value) ? value : [])
    .filter((ref) => ref && typeof ref === "object")
    .map((ref) => ({ ...ref }));
}

function cleanText(value = "") {
  return String(value || "").trim();
}

function stableHash(value) {
  return crypto.createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

module.exports = {
  FUNDING_PARTICIPANT_ROLES,
  FUNDING_PARTICIPANT_STATUSES,
  INVESTOR_ENTITY_TYPES,
  normalizeFundingParticipantRole,
  normalizeFundingParticipantStatus,
  normalizeInvestorEntities,
  normalizeInvestorEntityType,
  normalizeInvestorName
};
