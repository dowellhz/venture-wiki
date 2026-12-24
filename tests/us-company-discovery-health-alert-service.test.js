"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildDiscoveryHealthAssessment
} = require("../us-company/discovery-health-alert-service.js");

test("discovery health reports consecutive zero-new scans and high rejection", () => {
  const runs = Array.from({ length: 3 }, (_, index) => ({
    status: "succeeded",
    finishedAt: `2026-08-0${5 - index}T00:00:00.000Z`,
    autoCreated: 0,
    sourceResults: index === 0 ? [{
      id: "us-company-discovery-event-extraction",
      claimed: 16,
      rejected: 16
    }] : []
  }));
  const health = buildDiscoveryHealthAssessment({ runs });

  assert.equal(health.status, "critical");
  assert.equal(health.consecutiveZeroNew, 3);
  assert.equal(health.alerts.some((alert) => alert.code === "consecutive_zero_new_companies"), true);
  assert.equal(health.alerts.some((alert) => alert.code === "high_extraction_rejection_rate"), true);
  assert.equal(health.alerts.find((alert) => alert.code === "high_extraction_rejection_rate").notify, true);
});

test("discovery health does not emit the same high-rejection notification every scan", () => {
  const extraction = { id: "us-company-discovery-event-extraction", claimed: 16, rejected: 15 };
  const health = buildDiscoveryHealthAssessment({
    runs: [
      { status: "succeeded", finishedAt: "2026-08-05T00:00:00.000Z", autoCreated: 1, sourceResults: [extraction] },
      { status: "succeeded", finishedAt: "2026-08-04T18:00:00.000Z", autoCreated: 1, sourceResults: [extraction] }
    ]
  });

  assert.equal(health.alerts.find((alert) => alert.code === "high_extraction_rejection_rate").notify, false);
});

test("discovery health ignores retired search-only source failures", () => {
  const health = buildDiscoveryHealthAssessment({
    sourceHealth: [
      { sourceId: "finsmes-rss", consecutiveFailures: 21, lastError: "403 Forbidden" },
      { sourceId: "venturebeat-ai-rss", consecutiveFailures: 38, lastError: "429 Too Many Requests" },
      { sourceId: "techcrunch-startups-rss", consecutiveFailures: 3, lastError: "503" }
    ]
  });

  assert.equal(health.alerts.some((alert) => alert.sourceId === "finsmes-rss"), false);
  assert.equal(health.alerts.some((alert) => alert.sourceId === "venturebeat-ai-rss"), false);
  assert.equal(health.alerts.some((alert) => alert.sourceId === "techcrunch-startups-rss"), true);
});

test("discovery health reports sustained seven-day rejection even when the latest run recovered", () => {
  const health = buildDiscoveryHealthAssessment({
    runs: [{
      status: "succeeded",
      finishedAt: "2026-08-12T00:00:00.000Z",
      autoCreated: 1,
      sourceResults: [{ id: "us-company-discovery-event-extraction", claimed: 10, rejected: 6 }]
    }],
    discoveryMetrics: { extractedLast7d: 88, rejectedLast7d: 358 }
  });

  assert.equal(health.latestRejectionRate, 0.6);
  assert.ok(health.rollingRejectionRate > 0.8);
  assert.equal(health.status, "warning");
  assert.equal(health.alerts.some((alert) => alert.code === "sustained_high_extraction_rejection_rate"), true);
});

test("discovery health exposes active sources with persistently negligible acceptance", () => {
  const health = buildDiscoveryHealthAssessment({
    sourceHealth: [{
      sourceId: "siliconangle-ai-rss",
      acceptedEventCount: 4,
      rejectedEventCount: 298
    }, {
      sourceId: "prnewswire-venture-capital-rss",
      acceptedEventCount: 2,
      rejectedEventCount: 97
    }]
  });

  const alert = health.alerts.find((item) => item.code === "source_very_low_acceptance_rate");
  assert.equal(health.status, "warning");
  assert.equal(alert.sourceId, "siliconangle-ai-rss");
  assert.ok(alert.acceptedRate < 0.02);
  assert.equal(health.alerts.some((item) => item.sourceId === "prnewswire-venture-capital-rss"), false);
});

test("publication outside a scan immediately clears the zero-new streak", () => {
  const runs = Array.from({ length: 8 }, (_, index) => ({ status: "succeeded", autoCreated: 0,
    finishedAt: `2026-09-0${8 - index}T00:00:00.000Z` }));
  const health = buildDiscoveryHealthAssessment({ runs,
    discoveryMetrics: { latestPublicationAt: "2026-09-08T01:00:00.000Z", publishedLast24h: 1 } });
  assert.equal(health.consecutiveZeroNew, 0);
  assert.equal(health.publishedLast24h, 1);
});
