"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_CONFIG, normalizeConfig, normalizeUsSearchCategories } = require("../us-company/radar-config-service.js");

test("US radar config exposes normalized defaults for invalid containers", () => {
  const config = normalizeConfig(null);
  assert.equal(config.enabled, "0");
  assert.equal(config.intervalHours, DEFAULT_CONFIG.intervalHours);
  assert.equal(config.autoLinkEnabled, "0");
  assert.equal(config.requireUsLocation, "0");
  assert.equal(config.searchLanguage, "en-US");
});

test("US radar config clamps numeric, decimal and flag values", () => {
  const config = normalizeConfig({
    enabled: true, intervalHours: 0, lookbackDays: -5, maxCandidates: 0,
    autoEnrichEnabled: 1, maxEnrichments: 99, searchTimeoutSeconds: 1,
    autoPublishEnabled: "1", autoPublishMinConfidence: 2,
    maxPublishAttempts: 99, publishRetryDelaySeconds: 1,
    minSources: 0, minStrongSources: -2,
    discoverySearchEnabled: false, discoverySearchQueryLimit: "bad",
    discoverySearchCandidatePageLimit: 0, discoverySearchHydratedPageLimit: -1,
    discoverySearchTargetUsablePages: 0, discoverySearchResultLimit: 0,
    discoveryStructuredExplorationLimit: 99,
    discoverySearchRequirePublishedAt: 1, discoveryAiNameNormalizationEnabled: "1",
    discoveryAiNameNormalizationMaxCandidates: -2, discoveryAiNameMinConfidence: -1
  });
  assert.equal(config.enabled, "1");
  assert.equal(config.intervalHours, DEFAULT_CONFIG.intervalHours);
  assert.equal(config.lookbackDays, "1");
  assert.equal(config.maxCandidates, DEFAULT_CONFIG.maxCandidates);
  assert.equal(config.maxEnrichments, "10");
  assert.equal(config.searchTimeoutSeconds, "5");
  assert.equal(config.autoPublishMinConfidence, "1");
  assert.equal(config.maxPublishAttempts, "5");
  assert.equal(config.publishRetryDelaySeconds, "60");
  assert.equal(config.minSources, "2");
  assert.equal(config.minStrongSources, "1");
  assert.equal(config.discoverySearchQueryLimit, DEFAULT_CONFIG.discoverySearchQueryLimit);
  assert.equal(config.discoveryStructuredExplorationLimit, "8");
  assert.equal(config.discoveryAiNameMinConfidence, "0");
});

test("US radar config falls back from invalid publish retry values", () => {
  const config = normalizeConfig({
    maxPublishAttempts: "invalid",
    publishRetryDelaySeconds: "invalid"
  });
  assert.equal(config.maxPublishAttempts, "2");
  assert.equal(config.publishRetryDelaySeconds, "1800");
});

test("US radar config accepts and sanitizes direct Bing URLs", () => {
  assert.equal(normalizeConfig({ directBingBaseUrl: "https://www.bing.com/search/?q=x#top" }).directBingBaseUrl, "https://www.bing.com/search");
  assert.equal(normalizeConfig({ directBingBaseUrl: "ftp://example.test" }).directBingBaseUrl, DEFAULT_CONFIG.directBingBaseUrl);
  assert.equal(normalizeConfig({ directBingBaseUrl: "not a url" }).directBingBaseUrl, DEFAULT_CONFIG.directBingBaseUrl);
  assert.equal(normalizeConfig({ directBingBaseUrl: "" }).directBingBaseUrl, DEFAULT_CONFIG.directBingBaseUrl);
});

test("US radar search categories retain supported unique values and restore defaults", () => {
  assert.equal(normalizeUsSearchCategories(" news,GENERAL,news,images "), "news,general");
  assert.equal(normalizeUsSearchCategories("images,videos"), "general,news");
  assert.equal(normalizeUsSearchCategories(""), "general,news");
});
