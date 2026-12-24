"use strict";

function createSourceSafetyService({
  hostname,
  normalizeText,
  normalizeUrlForCompare
} = {}) {
  const getHostname = requireDependency(hostname, "hostname");
  const normalize = requireDependency(normalizeText, "normalizeText");
  const normalizeUrl = requireDependency(normalizeUrlForCompare, "normalizeUrlForCompare");

  function filterPagesForAiNormalization(pages = [], sourceClassifications = []) {
    const blocked = new Set((Array.isArray(sourceClassifications) ? sourceClassifications : [])
      .filter((item) => item.blocked)
      .map((item) => pageClassificationKey(item))
      .filter(Boolean));
    if (!blocked.size) return pages;
    return (Array.isArray(pages) ? pages : []).filter((page) => !blocked.has(pageClassificationKey(page)));
  }

  function pageClassificationKey(value = {}) {
    const urlKey = normalizeUrl(value.url || "");
    if (urlKey) return `url:${urlKey}`;
    const title = normalize(value.title || "").toLowerCase();
    return title ? `title:${title}` : "";
  }

  function cleanBlockedSourceVerificationIssues(candidate = {}, sourceClassifications = []) {
    const issues = Array.isArray(candidate.verificationIssues) ? candidate.verificationIssues : [];
    if (!issues.length) return { ...candidate, verificationIssues: issues };
    const tokens = buildBlockedSourceTokens(sourceClassifications);
    if (!tokens.length) return { ...candidate, verificationIssues: issues };
    const verificationIssues = issues.filter((issue) => {
      const text = normalize(issue).toLowerCase();
      if (!text) return false;
      return !tokens.some((token) => text.includes(token));
    });
    return { ...candidate, verificationIssues };
  }

  function buildBlockedSourceTokens(sourceClassifications = []) {
    const tokens = new Set();
    for (const item of Array.isArray(sourceClassifications) ? sourceClassifications : []) {
      if (!item?.blocked) continue;
      const host = getHostname(item.url || "");
      for (const token of host.split(".")) {
        const clean = normalizeBlockedSourceToken(token);
        if (clean) tokens.add(clean);
      }
      const title = normalize(item.title || "").toLowerCase();
      for (const token of title.split(/[^a-z0-9]+/i)) {
        const clean = normalizeBlockedSourceToken(token);
        if (clean) tokens.add(clean);
      }
    }
    return Array.from(tokens);
  }

  function filterAiPatchBlockedSources(aiPatch = null, sourceClassifications = []) {
    if (!aiPatch || typeof aiPatch !== "object" || aiPatch.aiNormalizationError) return aiPatch;
    const blockedUrls = new Set((Array.isArray(sourceClassifications) ? sourceClassifications : [])
      .filter((item) => item.blocked)
      .map((item) => normalizeUrl(item.url || ""))
      .filter(Boolean));
    if (!blockedUrls.size) return aiPatch;
    const isAllowed = (url) => {
      const key = normalizeUrl(url || "");
      return !key || !blockedUrls.has(key);
    };
    return {
      ...aiPatch,
      relevantSourceUrls: filterSourceUrlArray(aiPatch.relevantSourceUrls, isAllowed),
      strongSourceUrls: filterSourceUrlArray(aiPatch.strongSourceUrls, isAllowed),
      sourceIdentityAssessments: filterSourceObjectArray(aiPatch.sourceIdentityAssessments, isAllowed),
      positioningAssessment: filterPositioningAssessment(aiPatch.positioningAssessment, isAllowed),
      founderProfiles: filterSourceObjectArray(aiPatch.founderProfiles, isAllowed),
      fundingEvents: filterSourceObjectArray(aiPatch.fundingEvents, isAllowed)
    };
  }

  return {
    cleanBlockedSourceVerificationIssues,
    filterAiPatchBlockedSources,
    filterPagesForAiNormalization
  };
}

function normalizeBlockedSourceToken(value = "") {
  const token = String(value || "").trim().toLowerCase();
  if (token.length < 3) return "";
  if (["www", "com", "net", "org", "news", "html", "https", "http"].includes(token)) return "";
  return token;
}

function filterSourceUrlArray(value, isAllowed) {
  if (!Array.isArray(value)) return value;
  return value.filter((url) => isAllowed(url));
}

function filterSourceObjectArray(value, isAllowed) {
  if (!Array.isArray(value)) return value;
  return value.filter((item) => isAllowed(item?.sourceUrl || item?.url));
}

function filterPositioningAssessment(value, isAllowed) {
  if (!value || typeof value !== "object") return value;
  return {
    ...value,
    evidenceUrls: filterSourceUrlArray(value.evidenceUrls, isAllowed)
  };
}

function requireDependency(value, name) {
  if (typeof value !== "function") throw new TypeError(`${name} dependency must be a function`);
  return value;
}

module.exports = {
  createSourceSafetyService
};
