"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createUsCompanyAdminRuntimeServices,
  createUsCompanyRadarRuntimeServices
} = require("../us-company/radar-runtime-services.js");

test("US radar runtime factory shares search, model and source processing ports", async () => {
  const searchCalls = [];
  const normalizeCalls = [];
  const sourceProcessingService = { recordSearchCandidates: async () => ({ ok: true }) };
  const services = createUsCompanyRadarRuntimeServices({
    searchPort: {
      search: async (...args) => {
        searchCalls.push(args);
        return { pages: [], providers: ["fake"] };
      }
    },
    repository: {},
    modelAnalysisService: {
      normalizeUsCompanyRadarCandidate: async (...args) => {
        normalizeCalls.push(args);
        return args[0];
      }
    },
    sourceProcessingService,
    discoveryOptions: {
      fetchImpl: async () => ({ ok: true, text: async () => "<rss><channel></channel></rss>" })
    }
  });

  const result = await services.discoveryService.discover({
    sources: [{ id: "fake", type: "rss", url: "https://example.com/feed" }],
    discoverySearchEnabled: "1",
    discoveryStructuredEventEnabled: "0",
    maxCandidates: 1
  });

  assert.equal(typeof services.enrichmentService.enrichCandidate, "function");
  assert.equal(services.sourceProcessingService, sourceProcessingService);
  assert.equal(searchCalls.length, 1);
  assert.deepEqual(result.sourceResults.at(-1).providers, ["fake"]);
  assert.equal(normalizeCalls.length, 0, "empty search results should not invoke semantic normalization");
});

test("US admin runtime factory owns external collaborator composition", () => {
  const discoveryService = { discover: async () => ({ candidates: [] }) };
  const enrichmentService = { enrichCandidate: async (candidate) => candidate };
  const profileService = { enhanceCandidateProfile: async (candidate) => candidate };
  const services = createUsCompanyAdminRuntimeServices({ discoveryService, enrichmentService, profileService });
  assert.equal(services.discoveryService, discoveryService);
  assert.equal(services.enrichmentService, enrichmentService);
  assert.equal(services.profileService, profileService);
  assert.equal(typeof services.profileSourceCompletionService.complete, "function");
  assert.equal(typeof services.manualEvidenceUrlService.supplementCandidate, "function");
});
