"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");

const TIER_A_HOSTS = [
  "hkexnews.hk", "sse.com.cn", "szse.cn", "cninfo.com.cn", "sec.gov",
  "gov.cn", "cnipa.gov.cn", "court.gov.cn",
  "dl.acm.org", "doi.org", "opg.optica.org", "pubmed.ncbi.nlm.nih.gov",
  "clinicaltrials.gov", "who.int", "iso.org", "ietf.org", "ieee.org"
];
const TIER_B_HOSTS = ["github.com", "arxiv.org", "openreview.net", "papers.ssrn.com"];
const COMPANY_ARTIFACT_TYPES = new Set(["company_website", "official_profile", "press_release"]);
const INDEPENDENT_ARTIFACT_TYPES = new Set(["benchmark", "industry_research", "patent", "regulatory", "standard"]);

function enrichProspectusSourceQuality(source = {}) {
  const url = singleLine(source.url);
  const host = safeHost(url);
  const artifactTypes = normalizeArtifactTypes(source);
  const declaredTier = normalizeTier(source.sourceTier || source.tier);
  const sourceTier = declaredTier || inferTier(host, artifactTypes);
  return {
    ...source,
    url,
    sourceTier,
    independence: normalizeIndependence(source.independence, sourceTier, artifactTypes),
    sourceHost: host
  };
}

function inferTier(host, artifactTypes = []) {
  if (matchesHost(host, TIER_A_HOSTS)) return "A";
  if (matchesHost(host, TIER_B_HOSTS)) return "B";
  if (artifactTypes.some((type) => COMPANY_ARTIFACT_TYPES.has(type))) return "C";
  return host ? "D" : "D";
}

function normalizeTier(value) {
  const tier = String(value || "").trim().toUpperCase();
  return ["A", "B", "C", "D"].includes(tier) ? tier : "";
}

function normalizeIndependence(value, tier, artifactTypes = []) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["independent", "company", "partner", "unknown"].includes(normalized)) return normalized;
  if (artifactTypes.some((type) => COMPANY_ARTIFACT_TYPES.has(type)) || artifactTypes.includes("filing")) return "company";
  if (artifactTypes.some((type) => INDEPENDENT_ARTIFACT_TYPES.has(type))) return "independent";
  return tier === "A" ? "independent" : "unknown";
}

function normalizeArtifactTypes(source = {}) {
  return Array.from(new Set([
    ...(Array.isArray(source.artifactTypes) ? source.artifactTypes : []),
    source.artifactType,
    source.evidenceType
  ].map((value) => singleLine(value).toLowerCase()).filter(Boolean)));
}

function safeHost(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function matchesHost(host, candidates) {
  return candidates.some((candidate) => host === candidate || host.endsWith(`.${candidate}`));
}

module.exports = {
  enrichProspectusSourceQuality,
  inferTier,
  normalizeIndependence,
  normalizeTier
};
