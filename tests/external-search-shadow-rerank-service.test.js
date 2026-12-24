"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createExternalSearchCandidateSelectionService
} = require("../crawler/external-search-candidate-selection-service.js");
const {
  createExternalSearchShadowRerankService
} = require("../crawler/external-search-shadow-rerank-service.js");

test("external search shadow rerank records a comparison without changing legacy selection", async () => {
  const events = [];
  const rerankerService = {
    isEnabled: () => true,
    rerankWithTrace: async ({ items }) => ({
      items: items.map((item, index) => ({
        ...item,
        rerankScore: index === 1 ? 0.9 : 0.1
      })).sort((left, right) => right.rerankScore - left.rerankScore),
      trace: {
        status: "live",
        cacheHits: 0,
        cacheMisses: items.length
      }
    })
  };
  const shadowRerankService = createExternalSearchShadowRerankService({
    rerankerService,
    audit: {
      record: async (type, payload) => events.push({ type, payload })
    }
  });
  const selectionService = createExternalSearchCandidateSelectionService({
    maxCandidatePages: 2,
    shadowRerankService
  });
  const pages = [{
    url: "https://example.com/legacy-first",
    title: "General Acme profile",
    searchSummary: "Generic company profile",
    query: "Acme funding"
  }, {
    url: "https://example.com/shadow-first",
    title: "Acme Series B funding",
    searchSummary: "Acme raised a Series B round",
    query: "Acme funding"
  }];

  const selection = selectionService.select(pages, {});
  await selectionService.observe(selection, {
    subject: "Acme",
    queries: [{
      query: "Acme funding",
      intendedFields: ["本轮融资", "融资历史"]
    }],
    context: {
      externalSearchScope: "company_research",
      waitForShadowRerank: true
    }
  });

  assert.deepEqual(selection.pages.map((page) => page.url), [
    "https://example.com/legacy-first",
    "https://example.com/shadow-first"
  ]);
  assert.equal(events[0].type, "crawler.external_search.shadow_rerank");
  assert.deepEqual(events[0].payload.legacySelectedUrls, [
    "https://example.com/legacy-first",
    "https://example.com/shadow-first"
  ]);
  assert.deepEqual(events[0].payload.shadowSelectedUrls, [
    "https://example.com/shadow-first",
    "https://example.com/legacy-first"
  ]);
  assert.equal(events[0].payload.scope, "company_research");
  assert.equal(events[0].payload.changedPositions, 2);
});

test("external search shadow rerank stays silent when reranker is disabled", async () => {
  let audits = 0;
  const service = createExternalSearchShadowRerankService({
    rerankerService: {
      isEnabled: () => false,
      rerankWithTrace: async () => {
        throw new Error("must not run");
      }
    },
    audit: { record: async () => { audits += 1; } }
  });
  const result = await service.observe({
    subject: "Acme",
    candidates: [{ title: "one" }, { title: "two" }]
  });
  assert.equal(result.status, "skipped");
  assert.equal(audits, 0);
});

test("external search shadow rerank records failure without changing the legacy comparison", async () => {
  const events = [];
  const service = createExternalSearchShadowRerankService({
    rerankerService: {
      isEnabled: () => true,
      rerankWithTrace: async () => {
        throw new Error("reranker process unavailable");
      }
    },
    audit: {
      record: async (type, payload) => events.push({ type, payload })
    }
  });
  const legacySelected = [{
    url: "https://example.com/one",
    title: "one"
  }, {
    url: "https://example.com/two",
    title: "two"
  }];

  const result = await service.observe({
    subject: "Acme",
    candidates: legacySelected,
    legacySelected
  });

  assert.equal(result.status, "failed");
  assert.equal(events[0].payload.failureReason, "reranker process unavailable");
  assert.equal(events[0].payload.changedPositions, 0);
  assert.deepEqual(
    events[0].payload.shadowSelectedUrls,
    events[0].payload.legacySelectedUrls
  );
});
