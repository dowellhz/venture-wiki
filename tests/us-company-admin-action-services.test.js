const assert = require("node:assert/strict");
const test = require("node:test");

const { createUsCompanyAdminCandidateActionService } = require("../us-company/admin-candidate-action-service.js");
const { createUsCompanyAdminScanConfigService, summarizeSourceResults } = require("../us-company/admin-scan-config-service.js");
const {
  createCandidateActionFixture,
  createScanConfigFixture
} = require("./helpers/us-company-admin-action-fixture.js");

test("US admin scan config service runs discovery, enrichment, automation, and records a run", async () => {
  let radar = {
    config: { autoEnrichEnabled: "1", maxCandidates: 10 },
    candidates: [{ id: "old", nameEn: "Old AI", status: "discovered" }],
    runs: []
  };
  const auditEvents = [];
  const service = createUsCompanyAdminScanConfigService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => {
      radar = next;
    },
    getStatus: async () => ({ ok: true, candidates: radar.candidates }),
    audit: { record: async (type, detail) => auditEvents.push({ type, detail }) },
    searchPort: null,
    discoveryService: {
      discover: async () => ({
        candidates: [{ id: "new", nameEn: "New AI", status: "discovered" }],
        sourceResults: [{ ok: true, fetched: 2, fundingItems: 1, candidates: 1, rejected: 0 }]
      })
    },
    enrichCandidateList: async (candidates) => candidates.map((candidate) => candidate.id === "new"
      ? { ...candidate, enrichmentStatus: "succeeded" }
      : candidate),
    enrichPendingCandidates: async () => ({ ok: true }),
    applyAutomation: async (candidates) => ({
      candidates: candidates.map((candidate) => candidate.id === "new"
        ? { ...candidate, status: "published_new", publishedUsCompanyId: "us_new" }
        : candidate),
      linked: 0,
      published: 1,
      archived: 0
    })
  });

  const result = await service.runManualScan({ actor: "tester" });

  assert.equal(result.ok, true);
  assert.equal(radar.runs.length, 1);
  assert.equal(radar.runs[0].found, 1);
  assert.equal(radar.runs[0].autoPublished, 1);
  assert.deepEqual(radar.runs[0].sourceSummary, { total: 1, ok: 1, failed: 0, fetched: 2, fundingItems: 1, candidates: 1, rejected: 0 });
  assert.equal(radar.candidates.find((candidate) => candidate.id === "new").publishedUsCompanyId, "us_new");
  assert.equal(auditEvents[0].type, "us_company.radar.scan");
});

test("US admin scan persists discovery health from rolling metrics and source health", async () => {
  const fixture = createScanConfigFixture({
    readDiscoveryEventMetrics: async () => ({ extractedLast7d: 87, rejectedLast7d: 340 }),
    readDiscoverySourceHealth: async () => [{
      sourceId: "siliconangle-ai-rss",
      acceptedEventCount: 16,
      rejectedEventCount: 1573
    }]
  });

  await fixture.service.runManualScan({ actor: "tester" });

  const health = fixture.getRadar().runs[0].discoveryHealth;
  assert.equal(health.status, "warning");
  assert.ok(health.rollingRejectionRate > 0.79);
  assert.equal(health.alerts.some((alert) => alert.code === "sustained_high_extraction_rejection_rate"), true);
  assert.equal(health.alerts.some((alert) => alert.code === "source_very_low_acceptance_rate"), true);
});

test("US admin scan reconciles candidates again after enrichment reveals one entity", async () => {
  let automatedCandidates = [];
  const fixture = createScanConfigFixture({
    discoveryService: {
      discover: async () => ({
        candidates: [{
          id: "new",
          nameEn: "River Labs",
          sourceUrl: "https://example.com/new",
          fundingAmount: "$1.1B",
          fundingRound: "Series C"
        }],
        sourceResults: []
      })
    },
    enrichCandidateList: async (candidates) => candidates.map((candidate) => candidate.id === "new"
      ? { ...candidate, nameEn: "River AI Inc.", enrichmentStatus: "succeeded" }
      : candidate),
    applyAutomation: async (candidates) => {
      automatedCandidates = candidates;
      return { candidates, linked: 0, published: 0, archived: 0, changed: false };
    }
  });
  fixture.setRadar({
    config: { autoEnrichEnabled: "1", maxCandidates: "10" },
    candidates: [{
      id: "old",
      nameEn: "River AI",
      sourceUrl: "https://example.org/old",
      fundingAmount: "$1.1 billion",
      fundingRound: "Series C"
    }],
    runs: []
  });

  await fixture.service.runManualScan({ actor: "tester" });

  assert.equal(automatedCandidates.length, 2);
  const retired = automatedCandidates.find((candidate) => candidate.id === "new");
  assert.equal(retired.mergedIntoCandidateId, "old");
  assert.equal(retired.enrichmentStatus, "skipped_duplicate");
  assert.match(retired.status, /^archived/);
  assert.equal(retired.sourceUrl, "https://example.com/new");
  assert.equal(automatedCandidates[0].id, "old");
  assert.equal(fixture.getRadar().runs[0].deduplicatedAfterEnrichment, 1);
});

test("US admin candidate action service publishes native candidates through injected service", async () => {
  let radar = {
    config: {},
    candidates: [{ id: "candidate_1", nameEn: "Native AI", status: "auto_publish_ready" }],
    runs: []
  };
  const auditEvents = [];
  const service = createUsCompanyAdminCandidateActionService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => {
      radar = next;
    },
    getStatus: async () => ({ ok: true, candidates: radar.candidates }),
    audit: { record: async (type, detail) => auditEvents.push({ type, detail }) },
    postgresWikiStore: {},
    canPublishNatively: () => true,
    publishCandidateNatively: async () => ({ companyId: "us_native" }),
    isCandidatePublishedToUsCompany: (candidate, companyId) => candidate.publishedUsCompanyId === companyId
  });

  const result = await service.createIngestJob({ candidateId: "candidate_1", actor: "tester" });
  const candidate = radar.candidates[0];

  assert.equal(result.ok, true);
  assert.equal(result.companyId, "us_native");
  assert.equal(candidate.status, "published_new");
  assert.equal(candidate.ingestStatus, "completed");
  assert.equal(candidate.publishedUsCompanyId, "us_native");
  assert.equal(auditEvents[0].type, "us_company.radar.native_publish");
});

test("US admin candidate action service restores and reviews China-company archives", async () => {
  let radar = {
    config: {},
    candidates: [{
      id: "candidate_cn",
      nameEn: "Example China AI",
      status: "archived_china_company",
      isChineseCompany: true,
      chinaCompanyConfidence: 0.96,
      chinaCompanyEvidenceUrls: ["https://example.com/a", "https://example.com/b"],
      archiveReason: "高置信度确认为中国公司",
      archivedAt: "2026-07-12T00:00:00.000Z"
    }],
    runs: []
  };
  const auditEvents = [];
  const service = createUsCompanyAdminCandidateActionService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => { radar = next; },
    getStatus: async () => ({ ok: true, candidates: radar.candidates }),
    audit: { record: async (type, detail) => auditEvents.push({ type, detail }) },
    postgresWikiStore: {},
    canPublishNatively: () => true,
    publishCandidateNatively: async () => ({ companyId: "unused" }),
    isCandidatePublishedToUsCompany: () => false
  });

  const result = await service.restoreChinaCompany({ candidateId: "candidate_cn", actor: "reviewer" });

  assert.equal(result.ok, true);
  assert.equal(radar.candidates[0].status, "enriched");
  assert.equal(radar.candidates[0].chinaCompanyReviewStatus, "false_positive");
  assert.equal(radar.candidates[0].archiveReason, "");
  assert.equal(auditEvents[0].type, "us_company.radar.china_company_restored");
});

test("US admin scan source summary counts empty and failed results", () => {
  assert.deepEqual(summarizeSourceResults([
    { ok: true, fetched: 3, fundingItems: 2, candidates: 2, rejected: 0 },
    { ok: false, fetched: 1, candidates: 0 }
  ]), {
    total: 2,
    ok: 1,
    failed: 1,
    fetched: 4,
    fundingItems: 2,
    candidates: 2,
    rejected: 0
  });
});

test("US admin scan search validates input and unavailable crawler", async () => {
  let fixture = createScanConfigFixture();
  assert.match((await fixture.service.testSearch({})).error, /搜索关键词/);
  assert.match((await fixture.service.testSearch({ query: "Acme funding" })).error, /不可用/);
});

test("US admin scan search maps readable pages and clamps fetch limits", async () => {
  const requests = [];
  const fixture = createScanConfigFixture({
    searchPort: { search: async (...args) => {
      requests.push(args);
      return {
        providers: ["BingDirect"], urls: ["u1", "u2"], pages: [
          { url: "https://a.test", title: "A", provider: "bing", intent: "funding", query: "q", rawText: "body", searchSummary: "summary" },
          { url: "", rawText: "ignored" },
          { url: "https://b.test", searchSnippet: "snippet" }
        ]
      };
    } }
  });
  const result = await fixture.service.testSearch({ companyName: "Acme", queryLimit: 99, maxCandidatePages: 0, maxHydratedPages: 99, targetUsablePages: -1, actor: "Admin" });
  assert.equal(result.searchTest.urlCount, 2);
  assert.equal(result.searchTest.pageCount, 2);
  assert.equal(result.searchTest.hydratedPages, 1);
  assert.equal(requests[0][2].queryLimit, 3);
  assert.equal(requests[0][2].maxCandidatePages, 8);
  assert.equal(requests[0][2].maxHydratedPages, 12);
  assert.equal(requests[0][2].targetUsablePages, 1);
  assert.equal(fixture.audits[0].type, "us_company.radar.search_test");
});

test("US admin scan config saves, starts and stops without automatic processing", async () => {
  const fixture = createScanConfigFixture();
  assert.match((await fixture.service.saveConfig({ enabled: "0", actor: "Admin" })).message, /已保存/);
  assert.equal(fixture.audits[0].type, "us_company.radar.config.update");
  assert.equal((await fixture.service.setEnabled({ actor: "Admin" }, "1")).action, "start");
  assert.equal((await fixture.service.setEnabled({ actor: "Admin" }, "0")).action, "stop");
  assert.equal(fixture.audits.some(({ type }) => type === "us_company.radar.start"), true);
  assert.equal(fixture.audits.some(({ type }) => type === "us_company.radar.stop"), true);
});

test("US admin scan processes existing candidates through enrich, automation or no-op", async () => {
  let fixture = createScanConfigFixture();
  let result = await fixture.service.processExistingCandidatesAfterConfigChange({ config: { autoEnrichEnabled: "1", maxEnrichments: "4" }, actor: "Admin" });
  assert.equal(result.payload.limit, "4");

  fixture = createScanConfigFixture({
    applyAutomation: async (items) => ({ candidates: items, linked: 1, published: 2, archived: 3, changed: true })
  });
  fixture.setRadar({ config: {}, candidates: [{ id: "c1" }] });
  result = await fixture.service.processExistingCandidatesAfterConfigChange({ config: { autoPublishEnabled: "1" } });
  assert.match(result.message, /自动忽略 3 条/);
  assert.equal(fixture.writes.length, 1);

  fixture = createScanConfigFixture();
  result = await fixture.service.processExistingCandidatesAfterConfigChange({ config: {} });
  assert.match(result.message, /没有需要/);
});

test("US admin manual scan bypasses enrichment and normalizes empty radar collections", async () => {
  let enriched = 0;
  let written;
  const service = createUsCompanyAdminScanConfigService({
    readRadarState: async () => ({ config: { autoEnrichEnabled: "0", maxCandidates: "5" }, candidates: null, runs: null }),
    writeRadarState: async (next) => { written = next; },
    getStatus: async () => ({ ok: true }), audit: { record: async () => {} }, searchPort: null,
    discoveryService: { discover: async () => ({ candidates: [{ id: "c1", status: "discovered" }] }) },
    enrichCandidateList: async (items) => { enriched += 1; return items; },
    enrichPendingCandidates: async () => ({}),
    applyAutomation: async (items) => ({ candidates: items, linked: 0, published: 0 })
  });
  const result = await service.runManualScan({ reason: "manual-test" });
  assert.equal(result.action, "scan");
  assert.equal(enriched, 0);
  assert.equal(written.runs.length, 1);
  assert.equal(written.runs[0].reason, "manual-test");
  assert.deepEqual(written.sourceResults, []);
});

test("US candidate actions archive individual and stale low-confidence candidates", async () => {
  const old = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000).toISOString();
  let fixture = createCandidateActionFixture({ candidates: [{ id: "c1", status: "discovered" }, { id: "c2" }] });
  const archived = await fixture.service.archiveCandidate({ candidateId: "c1" });
  assert.equal(archived.action, "archive-candidate");
  assert.equal(fixture.getRadar().candidates[0].status, "archived_low_confidence");
  assert.equal(fixture.audits[0].detail.actor, "US radar");

  fixture = createCandidateActionFixture({ candidates: [
    { id: "old", status: "low_confidence", confidence: 0.1, firstSeenAt: old },
    { id: "fresh", status: "low_confidence", confidence: 0.1, firstSeenAt: new Date().toISOString() }
  ] });
  const stale = await fixture.service.archiveStaleLowConfidence({ retentionDays: 1, actor: "tester" });
  assert.match(stale.message, /1 条/);
  assert.equal(fixture.getRadar().candidates[0].status, "archived_low_confidence");
  assert.equal(fixture.getRadar().candidates[1].status, "low_confidence");

  const none = await fixture.service.archiveStaleLowConfidence({ retentionDays: 1 });
  assert.match(none.message, /没有需要/);
});

test("US candidate linking validates targets and persists the best existing match", async () => {
  let fixture = createCandidateActionFixture();
  assert.match((await fixture.service.confirmLinkExisting({ candidateId: "missing" })).error, /未找到/);

  fixture = createCandidateActionFixture({ candidates: [{ id: "c1", matchCandidates: [] }] });
  assert.match((await fixture.service.confirmLinkExisting({ candidateId: "c1" })).error, /没有可链接/);

  fixture = createCandidateActionFixture({ candidates: [{ id: "c1", nameEn: "Acme", matchCandidates: [{ entryId: "e1", entryTitle: "Acme Inc" }] }] });
  const linked = await fixture.service.confirmLinkExisting({ candidateId: "c1", actor: "reviewer" });
  assert.equal(linked.action, "confirm-link-existing");
  assert.equal(fixture.getRadar().candidates[0].linkedEntryId, "e1");
  assert.equal(fixture.audits[0].detail.linkedEntryTitle, "Acme Inc");
});

test("US native publishing covers validation, unavailable and failed generation", async () => {
  let fixture = createCandidateActionFixture();
  assert.match((await fixture.service.createIngestJob({ candidateId: "missing" })).error, /未找到/);

  fixture = createCandidateActionFixture({ candidates: [{ id: "c1", linkedEntryId: "e1" }] });
  assert.match((await fixture.service.createIngestJob({ candidateId: "c1" })).error, /链接更新/);

  fixture = createCandidateActionFixture({ candidates: [{ id: "c1", nameEn: "Acme" }], canPublish: false });
  assert.match((await fixture.service.createIngestJob({ candidateId: "c1" })).error, /不可用/);

  fixture = createCandidateActionFixture({
    candidates: [{ id: "c1", companyName: "Acme" }],
    publish: async () => { throw new Error("profile failed"); }
  });
  const failed = await fixture.service.createIngestJob({ candidateId: "c1" });
  assert.equal(failed.ok, false);
  assert.equal(fixture.getRadar().candidates[0].ingestStatus, "failed");
  assert.equal(fixture.audits[0].type, "us_company.radar.native_publish_failed");
});

test("US company deletion validates store results and removes its radar candidate", async () => {
  let fixture = createCandidateActionFixture();
  assert.match((await fixture.service.deleteCompany({})).error, /id 不能为空/);
  assert.match((await fixture.service.deleteCompany({ id: "us-1" })).error, /删除不可用/);

  fixture = createCandidateActionFixture({ store: { deleteUsCompanyRecord: async () => null } });
  assert.match((await fixture.service.deleteCompany({ id: "us-1" })).error, /删除失败/);

  fixture = createCandidateActionFixture({
    candidates: [{ id: "c1", publishedUsCompanyId: "us-1" }, { id: "c2" }],
    store: {
      readUsCompanyById: async () => { throw new Error("read failed"); },
      deleteUsCompanyRecord: async () => ({ ok: true })
    }
  });
  const deleted = await fixture.service.deleteCompany({ companyId: "us-1", actor: "admin" });
  assert.equal(deleted.companyId, "us-1");
  assert.deepEqual(fixture.getRadar().candidates.map(({ id }) => id), ["c2"]);
  assert.equal(fixture.audits[0].detail.candidateDeleted, true);

  fixture = createCandidateActionFixture({ store: {
    readUsCompanyById: async () => ({ title: "Standalone" }),
    deleteUsCompanyRecord: async () => ({ ok: true })
  } });
  const standalone = await fixture.service.deleteCompany({ id: "us-2" });
  assert.match(standalone.message, /Standalone/);
  assert.equal(fixture.writes.length, 0);
});
