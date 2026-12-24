"use strict";

const AUTHORITY_LEVELS = Object.freeze({
  primary: 4,
  strong: 3,
  supporting: 2,
  weak: 1,
  unknown: 0
});

function classifyPersonSourceAuthority(source = {}) {
  const url = String(source.url || source.sourceUrl || "").trim();
  const host = sourceHost(url);

  if (isPatentRegistry(host)) return classification("patent_registry", "primary");
  if (isScholarlyRegistry(host)) return classification("scholarly_registry", "strong");
  if (isPublicationPrimary(host)) return classification("publication_primary", "primary");
  if (isOfficialInstitution(host)) return classification("official_institution", "primary");
  if (source.sourceType === "official_company") return classification("official_company", "strong");
  if (isProfessionalProfile(host)) return classification("professional_profile", "supporting");
  if (isRecognizedMedia(host)) return classification("recognized_media", "supporting");
  return classification(url ? "public_web" : "unknown", url ? "weak" : "unknown");
}

function hasAuthoritativePersonSources(sources = []) {
  return sources.some((source) => {
    const authority = source.authority || classifyPersonSourceAuthority(source);
    return AUTHORITY_LEVELS[authority.level] >= AUTHORITY_LEVELS.strong;
  });
}

function classification(kind, level) {
  return {
    kind,
    level,
    score: AUTHORITY_LEVELS[level] || 0
  };
}

function isPatentRegistry(host) {
  return hostMatches(host, [
    "patents.google.com",
    "pss-system.cponline.cnipa.gov.cn",
    "cnipa.gov.cn",
    "patentscope.wipo.int",
    "worldwide.espacenet.com",
    "patents.justia.com"
  ]);
}

function isScholarlyRegistry(host) {
  return hostMatches(host, [
    "orcid.org",
    "crossref.org",
    "api.crossref.org",
    "openalex.org",
    "scholar.google.com",
    "semanticscholar.org"
  ]);
}

function isPublicationPrimary(host) {
  return hostMatches(host, [
    "science.org",
    "nature.com",
    "cell.com",
    "acs.org",
    "pubs.acs.org",
    "wiley.com",
    "onlinelibrary.wiley.com",
    "springer.com",
    "sciencedirect.com",
    "ieee.org",
    "ieeexplore.ieee.org",
    "arxiv.org",
    "doi.org"
  ]);
}

function isOfficialInstitution(host) {
  return /\.(?:edu|ac)(?:\.[a-z]{2})?$/.test(host)
    || /\.edu\.cn$/.test(host)
    || hostMatches(host, ["cas.cn", "sustech.edu.cn", "lbl.gov", "gov.cn"]);
}

function isProfessionalProfile(host) {
  return hostMatches(host, [
    "linkedin.com",
    "researchgate.net",
    "github.com"
  ]);
}

function isRecognizedMedia(host) {
  return hostMatches(host, [
    "36kr.com",
    "cyzone.cn",
    "pedaily.cn",
    "techcrunch.com",
    "reuters.com",
    "bloomberg.com"
  ]);
}

function hostMatches(host, domains = []) {
  return Boolean(host) && domains.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function sourceHost(value = "") {
  try {
    return new URL(value).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

module.exports = {
  AUTHORITY_LEVELS,
  classifyPersonSourceAuthority,
  hasAuthoritativePersonSources,
  sourceHost
};
