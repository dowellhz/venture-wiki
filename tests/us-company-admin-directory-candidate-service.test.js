"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const service = require("../us-company/admin-directory-candidate-service.js");
const {
  buildStatusMetrics
} = require("../us-company/admin-directory-service.js");

test("US directory metrics cover operational states and option fallbacks", () => {
  const candidates = [
    { id: "d", status: "discovered", sourceStrength: "strong" },
    { id: "w", status: "discovered_weak" },
    { id: "e", status: "enriched", enrichmentStatus: "succeeded" },
    { id: "r", status: "auto_publish_ready" },
    { id: "q", status: "enriched", ingestStatus: "queued" },
    { id: "p", status: "published_new" },
    { id: "p2", publishedUsCompanyId: "us2" },
    { id: "l", status: "linked_existing" },
    { id: "l2", linkedEntryId: "e2", matchStatus: "linked_existing" },
    { id: "m", linkedEntryId: "e3", matchStatus: "linked_existing_candidate" },
    { id: "a", status: "archived_low_confidence" },
    { id: "f", status: "failed" },
    { id: "f2", enrichmentStatus: "failed" },
    { id: "f3", ingestStatus: "failed" }
  ];
  const metrics = service.buildMetrics(candidates, { radarCandidateCount: "20", directoryItemCount: "7" });
  assert.deepEqual({ total: metrics.total, totalCandidates: metrics.totalCandidates, generatedCompanies: metrics.generatedCompanies }, { total: 14, totalCandidates: 20, generatedCompanies: 7 });
  assert.deepEqual([metrics.discovered, metrics.ready, metrics.ingesting, metrics.published, metrics.linked, metrics.archived, metrics.failed], [7, 1, 1, 2, 2, 1, 3]);
  assert.equal(metrics.strongSource, 1);
  const fallback = service.buildMetrics(candidates, { radarCandidateCount: "bad", directoryItemCount: "bad" });
  assert.equal(fallback.totalCandidates, 14);
  assert.equal(fallback.generatedCompanies, fallback.published);
  assert.deepEqual(service.buildDirectoryMetrics(candidates), { total: 14, published: 2, linked: 2 });
});

test("US status metrics preserve database blocking counts when showing a page of candidates", () => {
  const metrics = buildStatusMetrics({
    candidates: [
      {
        status: "published_new",
        publishedUsCompanyId: "published_1",
        automationDecision: { missing: ["至少 2 个融资字段"] }
      },
      {
        status: "archived_low_confidence",
        automationDecision: { missing: ["公司定位"] }
      },
      {
        status: "enriched",
        enrichmentAttempts: 2,
        automationDecision: { missing: ["至少 2 个独立来源"] }
      }
    ],
    directoryItems: [],
    precomputedMetrics: {
      active: 19,
      blockingReasons: { positioning: 7, funding: 5, sources: 3, retryExhausted: 9, staleRunning: 0 }
    },
    radarCandidateCount: 30
  });

  assert.deepEqual(metrics.blockingReasons, {
    positioning: 7,
    funding: 5,
    sources: 3,
    retryExhausted: 9,
    staleRunning: 0
  });
});

test("overseas radar counts exhausted publication attempts separately from ready candidates", () => {
  const metrics = service.buildMetrics([
    { status: "auto_publish_ready" },
    { status: "auto_publish_ready", ingestStatus: "failed", ingestAttempts: 2, ingestRetryExhaustedAt: "2026-11-19" },
    { status: "auto_publish_ready", publishCheckpoint: { status: "retry_exhausted" } },
    { status: "auto_publish_ready", ingestStatus: "queued" }
  ]);
  assert.equal(metrics.ready, 1);
  assert.equal(metrics.publishRetryExhausted, 2);
  assert.equal(metrics.ingesting, 1);
});

test("US directory maps entries and deduplicates directory identities", () => {
  assert.equal(service.entryToDirectoryItem(), null);
  const native = service.entryToDirectoryItem({ id: "us1", type: "US公司", nameEn: "Acme", description: "desc", updated_at: "2026", tags: "bad" });
  assert.equal(native.publishedEntryId, "");
  assert.equal(native.publishedUsCompanyId, "us1");
  assert.equal(native.oneLinerZh, "desc");
  assert.equal(native.updatedAt, "2026");
  assert.deepEqual(native.tags, []);
  const legacy = service.entryToDirectoryItem({ id: "e1", title: "Legacy", type: "公司", summary: "summary", tags: ["US"] });
  assert.equal(legacy.publishedEntryId, "e1");
  const merged = service.mergeDirectoryItems([
    { id: "entry:us1", publishedUsCompanyId: "us1", nameEn: "Acme" },
    { id: "entry:us2", nameEn: "Beta" }, {}
  ], [
    { id: "c1", publishedUsCompanyId: "us1", nameEn: "Duplicate" },
    { nameEn: "Beta" }, { id: "c3", nameEn: "Gamma" }
  ]);
  assert.deepEqual(merged.map(({ nameEn }) => nameEn), ["Acme", "Beta", "Beta", "Gamma"]);
  assert.deepEqual(service.mergeDirectoryItems(), []);
});

test("US status merge normalizes published and synthetic records", () => {
  const merged = service.mergeStatusCandidatesWithDirectoryItems([
    { id: "c1", nameEn: "Acme", publishedUsCompanyId: "us1", ingestStatus: "" },
    { id: "c2", nameEn: "Archived", status: "archived_low_confidence", publishedUsCompanyId: "us2" },
    { id: "c3", nameEn: "Active", status: "discovered" },
    { id: "duplicate-name", nameEn: "Acme" }
  ], [
    { id: "entry:us1", nameEn: "Acme", publishedUsCompanyId: "us1" },
    { id: "entry:us4", companyName: "Delta", publishedEntryTitle: "Delta Entry", status: "", ingestStatus: "", sourceType: "" },
    {}, { id: "entry:c3", nameEn: "Active" }
  ]);
  assert.equal(merged.find(({ id }) => id === "c1").status, "published_new");
  assert.equal(merged.find(({ id }) => id === "c1").ingestStatus, "completed");
  assert.equal(merged.find(({ id }) => id === "c2").status, "archived_low_confidence");
  const synthetic = merged.find(({ id }) => id === "us4");
  assert.equal(synthetic.syntheticRadarCandidate, true);
  assert.equal(synthetic.status, "published_new");
  assert.equal(synthetic.sourceType, "us_company_record");
  assert.equal(service.mergeStatusCandidatesWithDirectoryItems("bad", "bad").length, 0);
});

test("US directory filters search sort and normalizers cover fallbacks", () => {
  const candidates = [
    { id: "a", nameEn: "Beta", status: "published_new", updatedAt: "2026-01-02", fundingDate: "2025-01", oneLinerZh: "robot software" },
    { id: "b", companyName: "Alpha", linkedEntryId: "e1", matchStatus: "linked_existing", linkedAt: "2026-01-03", sourcePublishedAt: "2026-02", investors: "Fund" },
    { id: "c", nameEn: "Gamma", status: "discovered", ingestCompletedAt: "2026-01-01", headquartersText: "New York" }
  ];
  assert.equal(service.normalizeDirectoryFilter("bad"), "all");
  assert.equal(service.normalizeDirectoryFilter(" published "), "published");
  assert.equal(service.normalizeDirectorySort("bad"), "updated_desc");
  assert.equal(service.normalizeDirectorySort(" name_asc "), "name_asc");
  assert.equal(service.normalizeSearch(`  hello   world ${"x".repeat(200)}`).length, 120);
  assert.equal(service.normalizeLimit("bad", 8, 20), 8);
  assert.equal(service.normalizeLimit(0, 8, 20), 8);
  assert.equal(service.normalizeLimit(99, 8, 20), 20);
  assert.deepEqual(service.applyDirectoryFilter(candidates, "published").map(({ id }) => id), ["a"]);
  assert.deepEqual(service.applyDirectoryFilter(candidates, "linked").map(({ id }) => id), ["b"]);
  assert.equal(service.applyDirectoryFilter(candidates), candidates);
  assert.equal(service.applyDirectorySearch(candidates, "").length, 3);
  assert.deepEqual(service.applyDirectorySearch(candidates, "robot software").map(({ id }) => id), ["a"]);
  assert.deepEqual(service.applyDirectorySearch(candidates, "fund alpha").map(({ id }) => id), ["b"]);
  assert.deepEqual(service.sortDirectoryCandidates(candidates, "name_asc").map(({ id }) => id), ["b", "a", "c"]);
  assert.deepEqual(service.sortDirectoryCandidates(candidates, "funding_desc").map(({ id }) => id), ["b", "a", "c"]);
  assert.deepEqual(service.sortDirectoryCandidates(candidates, "updated_desc").map(({ id }) => id), ["b", "a", "c"]);
  assert.notEqual(service.sortDirectoryCandidates(candidates), candidates);
});
