"use strict";

const HIGH_RISK_DOMAINS = new Set(["companyBasic", "leadership", "financials", "funding", "technology"]);
const TARGET_COMPANY_SOURCE_TYPES = new Set([
  "user_pdf",
  "company_official",
  "management_statement"
]);
const AUTHORITATIVE_SOURCE_TYPES = new Set(["regulatory", "registry"]);

function createMeetingSumDataVerificationService() {
  function verify({ claims = [], sources = [] } = {}) {
    const sourceById = new Map(sources.map((source) => [source.id, source]));
    const normalized = applyCrossClaimSupport(
      claims.map((claim) => verifySingleClaim(claim, sourceById)),
      sourceById
    );
    const conflicts = detectConflicts(normalized);
    const conflictByClaimId = new Map(conflicts.flatMap((conflict) => (
      conflict.claimIds.map((claimId) => [claimId, conflict])
    )));
    const verifiedClaims = normalized.map((claim) => {
      const conflict = conflictByClaimId.get(claim.id);
      if (!conflict) return claim;
      return {
        ...claim,
        claimType: "conflict",
        verificationStatus: "conflicted",
        conflicts: conflict.claimIds.filter((id) => id !== claim.id)
          .map((claimId) => ({ claimId, reason: conflict.reason }))
      };
    });
    return {
      claims: verifiedClaims,
      conflicts,
      findings: buildVerificationFindings(verifiedClaims, conflicts)
    };
  }

  return { verify };
}

function applyCrossClaimSupport(claims = [], sourceById = new Map()) {
  const groups = new Map();
  for (const claim of claims) {
    if (!hasComparableValue(claim)) continue;
    const key = `${comparisonKey(claim)}|${normalizedValueKey(claim)}`;
    const rows = groups.get(key) || [];
    rows.push(claim);
    groups.set(key, rows);
  }
  const patchById = new Map();
  for (const rows of groups.values()) {
    const sourceRefs = uniqueStrings(rows.flatMap((claim) => claim.sourceRefs));
    const sources = sourceRefs.map((id) => sourceById.get(id)).filter(Boolean);
    const families = uniqueStrings(sources.map(sourceIndependenceKey));
    const independentFamilies = families.filter((key) => key && key !== "target_company");
    const authoritative = rows.some((claim) => sources.some((source) => sourceIsAuthoritativeFor(source, claim)));
    const status = authoritative
      ? "authoritative_record"
      : families.length >= 2 && independentFamilies.length
        ? "cross_supported"
        : rows.length >= 2
          ? "source_consistent"
          : "";
    if (!status) continue;
    for (const claim of rows) {
      patchById.set(claim.id, {
        sourceRefs,
        verificationStatus: status,
        claimType: ["cross_supported", "authoritative_record"].includes(status)
          ? "externally_supported"
          : claim.claimType
      });
    }
  }
  return claims.map((claim) => ({ ...claim, ...(patchById.get(claim.id) || {}) }));
}

function verifySingleClaim(claim = {}, sourceById = new Map()) {
  const sources = claim.sourceRefs.map((id) => sourceById.get(id)).filter(Boolean);
  const families = uniqueStrings(sources.map(sourceIndependenceKey));
  const independentFamilies = families.filter((key) => key && key !== "target_company");
  const authoritative = sources.some((source) => sourceIsAuthoritativeFor(source, claim));
  let verificationStatus = "unverified";
  if (authoritative) {
    verificationStatus = "authoritative_record";
  } else if (families.length >= 2 && independentFamilies.length) {
    verificationStatus = "cross_supported";
  } else if (sources.length >= 2 || claim.sourceRefs.length >= 2) {
    verificationStatus = "source_consistent";
  }
  return {
    ...claim,
    verificationStatus,
    claimType: verificationStatus === "cross_supported" || verificationStatus === "authoritative_record"
      ? "externally_supported"
      : claim.claimType
  };
}

function detectConflicts(claims = []) {
  const comparable = claims.filter((claim) => hasComparableValue(claim));
  const groups = new Map();
  for (const claim of comparable) {
    const key = comparisonKey(claim);
    const rows = groups.get(key) || [];
    rows.push(claim);
    groups.set(key, rows);
  }
  const conflicts = [];
  for (const [key, rows] of groups) {
    const values = new Map();
    for (const row of rows) {
      const normalized = normalizedValueKey(row);
      const same = values.get(normalized) || [];
      same.push(row);
      values.set(normalized, same);
    }
    if (values.size < 2) continue;
    const claimIds = rows.map((row) => row.id);
    conflicts.push({
      key,
      domain: rows[0].domain,
      metric: rows[0].metric,
      claimIds,
      values: [...values.entries()].map(([value, claimsForValue]) => ({
        value,
        claimIds: claimsForValue.map((claim) => claim.id),
        sourceRefs: uniqueStrings(claimsForValue.flatMap((claim) => claim.sourceRefs))
      })),
      severity: HIGH_RISK_DOMAINS.has(rows[0].domain) ? "high" : "warn",
      reason: "相同主体、期间、范围和指标存在不同数值或口径。"
    });
  }
  return conflicts;
}

function buildVerificationFindings(claims, conflicts) {
  const findings = conflicts.map((conflict) => ({
    code: "data_conflict",
    severity: conflict.severity,
    domain: conflict.domain,
    claimIds: conflict.claimIds,
    message: conflict.reason
  }));
  for (const claim of claims) {
    if (!isQuantitativeClaim(claim) || claim.verificationStatus !== "unverified") continue;
    findings.push({
      code: "quantitative_claim_unverified",
      severity: HIGH_RISK_DOMAINS.has(claim.domain) ? "warn" : "info",
      domain: claim.domain,
      claimIds: [claim.id],
      message: "量化数据只有单一来源，必须按材料或公司自述展示。"
    });
  }
  return findings;
}

function sourceIsAuthoritativeFor(source = {}, claim = {}) {
  if (!AUTHORITATIVE_SOURCE_TYPES.has(source.sourceType)) return false;
  const scopes = Array.isArray(source.authoritativeFor) ? source.authoritativeFor : [];
  return scopes.includes(claim.domain) || scopes.includes(claim.metric);
}

function sourceIndependenceKey(source = {}) {
  if (
    TARGET_COMPANY_SOURCE_TYPES.has(source.sourceType)
    && !["peer_company", "technology_project", "independent"].includes(source.relationToTarget)
  ) return "target_company";
  return String(
    source.independenceKey
    || source.publisherIdentity
    || hostname(source.url)
    || source.publisher
    || source.id
    || ""
  ).trim().toLowerCase();
}

function comparisonKey(claim = {}) {
  return [
    normalizedText(claim.subjectId),
    normalizedText(claim.domain),
    normalizedText(claim.metric),
    normalizedText(claim.period || dateRange(claim)),
    normalizedText(claim.scope),
    normalizedText(claim.unit),
    normalizedText(claim.currency)
  ].join("|");
}

function normalizedValueKey(claim = {}) {
  if (typeof claim.value === "number") return String(claim.value);
  const numeric = normalizeNumericText(claim.value ?? claim.rawValue);
  return numeric || normalizedText(claim.value ?? claim.rawValue);
}

function hasComparableValue(claim = {}) {
  return Boolean(
    claim.metric
    && (claim.value !== null && claim.value !== undefined && claim.value !== "")
    && (claim.period || claim.periodStart || claim.periodEnd || claim.asOfDate)
  );
}

function isQuantitativeClaim(claim = {}) {
  return Boolean(
    typeof claim.value === "number"
    || claim.unit
    || claim.currency
    || /(?:金额|收入|营收|ARR|GMV|客户数|增长率|毛利率|估值|融资|准确率|速度|能耗|吞吐量|产能|出货|良率)/i
      .test(`${claim.metric} ${claim.text}`)
  );
}

function normalizeNumericText(value) {
  const text = String(value ?? "").replace(/[,，\s]/g, "");
  return /^[+-]?\d+(?:\.\d+)?%?$/.test(text) ? text : "";
}

function dateRange(claim = {}) {
  return [claim.periodStart, claim.periodEnd, claim.asOfDate].filter(Boolean).join("/");
}

function hostname(value) {
  try {
    return new URL(String(value || "")).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function normalizedText(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function uniqueStrings(values = []) {
  return [...new Set(values.map((item) => String(item || "").trim()).filter(Boolean))];
}

module.exports = {
  AUTHORITATIVE_SOURCE_TYPES,
  HIGH_RISK_DOMAINS,
  TARGET_COMPANY_SOURCE_TYPES,
  applyCrossClaimSupport,
  comparisonKey,
  createMeetingSumDataVerificationService,
  detectConflicts,
  sourceIndependenceKey
};
