"use strict";

const DEFAULT_CONFIG = {
  enabled: "0",
  intervalHours: "12",
  lookbackDays: "14",
  maxCandidates: "80",
  autoEnrichEnabled: "0",
  maxEnrichments: "3",
  maxEnrichmentAttempts: "2",
  enrichmentTimeoutSeconds: "180",
  searchTimeoutSeconds: "30",
  autoLinkEnabled: "0",
  autoPublishEnabled: "0",
  autoPublishMinConfidence: "0.86",
  maxPublishAttempts: "2",
  publishRetryDelaySeconds: "1800",
  autoLinkMinConfidence: "0.90",
  minSources: "2",
  minStrongSources: "1",
  requireWebsite: "0",
  requireUsLocation: "0",
  lowConfidenceRetentionDays: "3",
  autoArchiveInsufficientEvidenceEnabled: "1",
  startupSiteSearchEnabled: "0",
  searchLanguage: "en-US",
  searchCategories: "general,news",
  directBingBaseUrl: "https://www.bing.com",
  discoverySearchEnabled: "1",
  discoverySearchQueryLimit: "20",
  discoverySearchCandidatePageLimit: "24",
  discoverySearchHydratedPageLimit: "18",
  discoverySearchTargetUsablePages: "12",
  discoverySearchResultLimit: "8",
  discoverySearchRequirePublishedAt: "0",
  discoveryStructuredEventEnabled: "1",
  discoveryStructuredExplorationLimit: "2",
  discoveryEventProcessingLimit: "16",
  discoveryEventMaxAttempts: "5",
  discoveryAiNameNormalizationEnabled: "1",
  discoveryAiNameNormalizationMaxCandidates: "8",
  discoveryAiNameMinConfidence: "0.72"
};

function normalizeConfig(value = {}) {
  const config = { ...DEFAULT_CONFIG, ...(value && typeof value === "object" ? value : {}) };
  return {
    enabled: normalizeFlag(config.enabled),
    intervalHours: String(Math.max(1, Number(config.intervalHours || DEFAULT_CONFIG.intervalHours))),
    lookbackDays: String(Math.max(1, Number(config.lookbackDays || DEFAULT_CONFIG.lookbackDays))),
    maxCandidates: String(Math.max(1, Number(config.maxCandidates || DEFAULT_CONFIG.maxCandidates))),
    autoEnrichEnabled: normalizeFlag(config.autoEnrichEnabled),
    maxEnrichments: String(Math.max(1, Math.min(10, Number(config.maxEnrichments || DEFAULT_CONFIG.maxEnrichments)))),
    maxEnrichmentAttempts: String(Math.max(1, Math.min(5, Number(config.maxEnrichmentAttempts || DEFAULT_CONFIG.maxEnrichmentAttempts)))),
    enrichmentTimeoutSeconds: String(Math.max(30, Math.min(900, Number(config.enrichmentTimeoutSeconds || DEFAULT_CONFIG.enrichmentTimeoutSeconds)))),
    searchTimeoutSeconds: String(Math.max(5, Number(config.searchTimeoutSeconds || DEFAULT_CONFIG.searchTimeoutSeconds))),
    autoLinkEnabled: "0",
    autoPublishEnabled: normalizeFlag(config.autoPublishEnabled),
    autoPublishMinConfidence: normalizeDecimal(config.autoPublishMinConfidence, DEFAULT_CONFIG.autoPublishMinConfidence, 0.82, 1),
    maxPublishAttempts: normalizeInteger(config.maxPublishAttempts, DEFAULT_CONFIG.maxPublishAttempts, 1, 5),
    publishRetryDelaySeconds: normalizeInteger(config.publishRetryDelaySeconds, DEFAULT_CONFIG.publishRetryDelaySeconds, 60, 86_400),
    autoLinkMinConfidence: DEFAULT_CONFIG.autoLinkMinConfidence,
    minSources: normalizeInteger(config.minSources, DEFAULT_CONFIG.minSources, 2),
    minStrongSources: normalizeInteger(config.minStrongSources, DEFAULT_CONFIG.minStrongSources, 1),
    requireWebsite: "0",
    requireUsLocation: "0",
    lowConfidenceRetentionDays: String(Math.max(0, Math.min(365, Number(config.lowConfidenceRetentionDays ?? DEFAULT_CONFIG.lowConfidenceRetentionDays)))),
    autoArchiveInsufficientEvidenceEnabled: normalizeFlag(config.autoArchiveInsufficientEvidenceEnabled),
    startupSiteSearchEnabled: "0",
    searchLanguage: "en-US",
    searchCategories: "general,news",
    directBingBaseUrl: normalizeUrlValue(config.directBingBaseUrl, DEFAULT_CONFIG.directBingBaseUrl),
    discoverySearchEnabled: normalizeFlag(config.discoverySearchEnabled),
    discoverySearchQueryLimit: normalizeInteger(config.discoverySearchQueryLimit, DEFAULT_CONFIG.discoverySearchQueryLimit, 1),
    discoverySearchCandidatePageLimit: normalizeInteger(config.discoverySearchCandidatePageLimit, DEFAULT_CONFIG.discoverySearchCandidatePageLimit, 1),
    discoverySearchHydratedPageLimit: normalizeInteger(config.discoverySearchHydratedPageLimit, DEFAULT_CONFIG.discoverySearchHydratedPageLimit, 1),
    discoverySearchTargetUsablePages: normalizeInteger(config.discoverySearchTargetUsablePages, DEFAULT_CONFIG.discoverySearchTargetUsablePages, 1),
    discoverySearchResultLimit: normalizeInteger(config.discoverySearchResultLimit, DEFAULT_CONFIG.discoverySearchResultLimit, 1),
    discoverySearchRequirePublishedAt: normalizeFlag(config.discoverySearchRequirePublishedAt),
    discoveryStructuredEventEnabled: normalizeFlag(config.discoveryStructuredEventEnabled),
    discoveryStructuredExplorationLimit: String(Math.max(0, Math.min(8, Number(
      config.discoveryStructuredExplorationLimit ?? DEFAULT_CONFIG.discoveryStructuredExplorationLimit
    )))),
    discoveryEventProcessingLimit: normalizeInteger(config.discoveryEventProcessingLimit, DEFAULT_CONFIG.discoveryEventProcessingLimit, 1),
    discoveryEventMaxAttempts: normalizeInteger(config.discoveryEventMaxAttempts, DEFAULT_CONFIG.discoveryEventMaxAttempts, 1),
    discoveryAiNameNormalizationEnabled: normalizeFlag(config.discoveryAiNameNormalizationEnabled),
    discoveryAiNameNormalizationMaxCandidates: normalizeInteger(config.discoveryAiNameNormalizationMaxCandidates, DEFAULT_CONFIG.discoveryAiNameNormalizationMaxCandidates, 0),
    discoveryAiNameMinConfidence: normalizeDecimal(config.discoveryAiNameMinConfidence, DEFAULT_CONFIG.discoveryAiNameMinConfidence, 0, 1)
  };
}

function normalizeFlag(value) {
  return value === true || value === "1" || value === 1 ? "1" : "0";
}

function normalizeUrlValue(value, fallback = "") {
  const raw = String(value || "").trim();
  if (!raw) return fallback;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return fallback;
    url.pathname = url.pathname.replace(/\/+$/, "");
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return fallback;
  }
}

function normalizeUsSearchCategories(value) {
  const categories = String(value || DEFAULT_CONFIG.searchCategories)
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item === "general" || item === "news");
  return Array.from(new Set(categories.length ? categories : ["general", "news"])).join(",");
}

function normalizeDecimal(value, fallback, min, max) {
  const number = Number(value);
  const parsed = Number.isFinite(number) ? number : Number(fallback);
  return String(Math.min(max, Math.max(min, parsed)));
}

function normalizeInteger(value, fallback, min, max = Number.POSITIVE_INFINITY) {
  const parsed = Number.parseInt(value, 10);
  const number = Number.isFinite(parsed) ? parsed : Number(fallback);
  return String(Math.min(max, Math.max(min, number)));
}

module.exports = {
  DEFAULT_CONFIG,
  normalizeConfig,
  normalizeUsSearchCategories
};
