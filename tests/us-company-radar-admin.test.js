const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyRadarAdminService, normalizeConfig, summarizeSourceResults } = require("../us-company/admin-service.js");

function createPassthroughComplexProfileService() {
  return {
    enhanceCandidateProfile: async (candidate) => ({
      ...candidate,
      sections: {
        ...(candidate.sections || {}),
        公司简介: candidate.sections?.公司简介 || candidate.oneLinerZh || candidate.descriptionZh || `${candidate.nameEn || candidate.companyName || "US 公司"} 复杂详情。`
      }
    })
  };
}

test("US radar search test uses configured direct Bing base URL without changing candidates", async () => {
  let state = {
    usCompanyRadar: {
      config: { directBingBaseUrl: "https://www.bing.com" },
      candidates: [{ id: "candidate_1", nameEn: "Existing" }],
      runs: []
    }
  };
  const calls = [];
  const service = createUsCompanyRadarAdminService({
    readState: async () => state,
    writeState: async (next) => { state = next; },
    searchPort: {
      search: async (subject, queries) => {
        calls.push({ subject, queries });
        return {
          providers: ["BingDirect"],
          urls: ["https://techcrunch.com/omen-ai"],
          pages: [{
            url: "https://techcrunch.com/omen-ai",
            title: "Omen AI raises Series A",
            intent: "BingNewsFallback/manual_test",
            query: queries[0].query,
            rawText: "Omen AI raised Series A funding."
          }]
        };
      }
    }
  });

  const result = await service.testSearch({ query: "Omen AI Series A" });

  assert.equal(result.ok, true);
  assert.equal(result.config.directBingBaseUrl, "https://www.bing.com");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.searchTest.urlCount, 1);
  assert.equal(result.searchTest.hydratedPages, 1);
  assert.deepEqual(calls[0].queries, [{ key: "manual_test", section: "funding_event", query: "Omen AI Series A" }]);
});

test("US radar source result summary counts fetch health", () => {
  assert.deepEqual(summarizeSourceResults([
    { ok: true, fetched: 10, fundingItems: 3, candidates: 2, rejected: 1 },
    { ok: false, error: "500" },
    { ok: true, fetched: 5, fundingItems: 1, candidates: 1, rejected: 0 }
  ]), {
    total: 3,
    ok: 2,
    failed: 1,
    fetched: 15,
    fundingItems: 4,
    candidates: 3,
    rejected: 1
  });
});

test("US radar config preserves discovery search budget settings", () => {
  const config = normalizeConfig({
    discoverySearchEnabled: "1",
    discoverySearchQueryLimit: "32",
    discoverySearchCandidatePageLimit: "48",
    discoverySearchHydratedPageLimit: "30",
    discoverySearchTargetUsablePages: "20",
    discoverySearchResultLimit: "12",
    discoverySearchRequirePublishedAt: "1",
    discoveryAiNameNormalizationMaxCandidates: "12"
  });

  assert.equal(config.discoverySearchEnabled, "1");
  assert.equal(config.discoverySearchQueryLimit, "32");
  assert.equal(config.discoverySearchCandidatePageLimit, "48");
  assert.equal(config.discoverySearchHydratedPageLimit, "30");
  assert.equal(config.discoverySearchTargetUsablePages, "20");
  assert.equal(config.discoverySearchResultLimit, "12");
  assert.equal(config.discoverySearchRequirePublishedAt, "1");
  assert.equal(config.discoveryAiNameNormalizationMaxCandidates, "12");
});

test("US radar config normalizes automation gate fields", () => {
  const config = normalizeConfig({
    autoEnrichEnabled: true,
    maxEnrichments: "20",
    autoLinkEnabled: true,
    autoPublishEnabled: "1",
    autoPublishMinConfidence: "2",
    autoLinkMinConfidence: "-1",
    minSources: "3",
    minStrongSources: "0",
    requireWebsite: "0",
    requireUsLocation: "1",
    lowConfidenceRetentionDays: "120"
  });
  assert.equal(config.autoEnrichEnabled, "1");
  assert.equal(config.maxEnrichments, "10");
  assert.equal(config.autoLinkEnabled, "0");
  assert.equal(config.autoPublishEnabled, "1");
  assert.equal(config.autoPublishMinConfidence, "1");
  assert.equal(config.autoLinkMinConfidence, "0.90");
  assert.equal(config.minSources, "3");
  assert.equal(config.minStrongSources, "1");
  assert.equal(config.requireWebsite, "0");
  assert.equal(config.requireUsLocation, "0");
  assert.equal(config.lowConfidenceRetentionDays, "120");
  assert.equal(config.maxEnrichmentAttempts, "2");
  assert.equal(config.enrichmentTimeoutSeconds, "180");
  assert.equal(config.autoArchiveInsufficientEvidenceEnabled, "1");
});

test("US radar admin uses dedicated radar store when available", async () => {
  let dedicatedState = { config: {}, candidates: [], runs: [] };
  let legacyWriteCalled = false;
  const service = createUsCompanyRadarAdminService({
    readState: async () => ({ usCompanyRadar: { config: { enabled: "0" } } }),
    writeState: async () => {
      legacyWriteCalled = true;
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readUsCompanyRadarState: async () => dedicatedState,
      writeUsCompanyRadarState: async (next) => {
        dedicatedState = next;
      }
    }
  });

  const result = await service.saveConfig({ usCompanyRadar: { enabled: "1", intervalHours: "6" } });

  assert.equal(result.ok, true);
  assert.equal(dedicatedState.config.enabled, "1");
  assert.equal(dedicatedState.config.intervalHours, "6");
  assert.equal(legacyWriteCalled, false);
});

test("admin scan can auto enrich discovered candidates", async () => {
  let savedState = { usCompanyRadar: { config: { autoEnrichEnabled: "1", maxEnrichments: "1" }, candidates: [], runs: [] } };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    discoveryService: {
      discover: async () => ({
        candidates: [{
          id: "candidate_1",
          nameEn: "Acme AI",
          sourceUrl: "https://example.com/acme",
          status: "discovered",
          confidence: 0.6,
          discoveredAt: "2026-06-30T00:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }],
        sourceResults: []
      })
    },
    enrichmentService: {
      enrichCandidate: async (candidate) => ({
        ...candidate,
        status: "enriched",
        enrichmentStatus: "succeeded",
        confidence: 0.75,
        sourceEvidence: [{ field: "website", value: "https://acmeai.com", sourceUrl: "https://acmeai.com" }]
      })
    }
  });
  const result = await service.runManualScan({ actor: "test" });
  assert.equal(result.latestRun.enriched, 1);
  assert.equal(result.candidates[0].status, "enriched");
  assert.equal(result.candidates[0].enrichmentStatus, "succeeded");
  assert.equal(result.candidates[0].archiveReason, undefined);
});

test("admin automation does not archive enriched overseas candidates only for location", async () => {
  let savedState = { usCompanyRadar: { config: { autoEnrichEnabled: "1", autoPublishEnabled: "1", maxEnrichments: "1" }, candidates: [], runs: [] } };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    discoveryService: {
      discover: async () => ({
        candidates: [{
          id: "candidate_non_us",
          nameEn: "Partly Group Ltd.",
          sourceUrl: "https://example.com/partly",
          status: "discovered",
          confidence: 0.8,
          discoveredAt: "2026-06-30T00:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }],
        sourceResults: []
      })
    },
    enrichmentService: {
      enrichCandidate: async (candidate) => ({
        ...candidate,
        status: "enriched",
        enrichmentStatus: "succeeded",
        confidence: 0.78,
        oneLinerEn: "New Zealand startup using AI to transform the automotive parts industry.",
        enrichmentError: "AI 整理判断为非美国公司",
        sourceEvidence: [{ field: "source", value: candidate.sourceUrl, sourceUrl: candidate.sourceUrl, sourceStrength: "strong" }],
        enrichmentSummary: { sourceCount: 1, strongSources: 1, evidenceCount: 1 }
      })
    }
  });
  const result = await service.runManualScan({ actor: "test" });
  assert.notEqual(result.candidates[0].status, "archived_low_confidence");
});

test("admin scan uses dedicated US store when it is available", async () => {
  const nativeWrites = [];
  let savedState = {
    usCompanyRadar: {
      config: {
        autoEnrichEnabled: "1",
        maxEnrichments: "1",
        autoPublishEnabled: "1"
      },
      candidates: [],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    profileService: createPassthroughComplexProfileService(),
    postgresWikiStore: {
      ...require("./helpers/durable-pipeline-store.js").createDurablePipelineStore(),
    commitUsCompanyPublish: async ({ company, sources, versions }) => {
        nativeWrites.push(["company", company.id, company.title]);
        nativeWrites.push(["support", company.id, sources.length, versions.length]);
        return { ok: true, companyId: company.id, sources: sources.length, versions: versions.length };
      },
      readUsCompanyRecords: async () => []
    },
    discoveryService: {
      discover: async () => ({
        candidates: [{
          id: "candidate_native_auto",
          nameEn: "Native Auto AI",
          sourceUrl: "https://example.com/native-auto",
          status: "discovered",
          confidence: 0.6,
          discoveredAt: "2026-06-30T00:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }],
        sourceResults: []
      })
    },
    enrichmentService: {
      enrichCandidate: async (candidate) => ({
        ...candidate,
        status: "auto_publish_ready",
        enrichmentStatus: "succeeded",
        confidence: 0.91,
        website: "https://native-auto.ai",
        fundingAmount: "$12M",
        fundingRound: "seed",
        oneLinerEn: "Native Auto AI is an AI software platform.",
        sourceUrls: ["https://native-auto.ai", "https://example.com/native-auto"],
        enrichmentSummary: { sourceCount: 2, strongSources: 1 }
      })
    }
  });

  const result = await service.runManualScan({ actor: "test" });

  assert.equal(result.latestRun.autoPublished, 1);
  assert.equal(result.candidates[0].ingestStatus, "completed");
  assert.equal(result.candidates[0].publishedUsCompanyId, "candidate_native_auto");
  assert.deepEqual(nativeWrites, [
    ["company", "candidate_native_auto", "Native Auto AI"],
    ["support", "candidate_native_auto", 1, 1]
  ]);
});
