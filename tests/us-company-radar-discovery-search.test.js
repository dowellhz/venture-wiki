const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyDiscoveryService } = require("../us-company/discovery-service.js");

test("discovery service can discover candidates from configured search", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => "<rss><channel></channel></rss>"
    }),
    searchPort: {
      search: async (entityName, queryItems, options) => {
        assert.equal(entityName, "Overseas startup funding discovery");
        assert.ok(queryItems.some((item) => item.query.includes("site:techcrunch.com")));
        assert.equal(options.purpose, "us_company_discovery");
        assert.equal(options.maxCandidatePages, 24);
        assert.equal(options.maxHydratedPages, 18);
        assert.equal(options.targetUsablePages, 12);
        assert.equal(options.searchResultLimit, 8);
        assert.equal(options.queryLimit, 20);
        return {
          pages: [{
            title: "https://techcrunch.com/delta-ai-series-a",
            url: "https://techcrunch.com/delta-ai-series-a",
            searchSummary: "Delta AI raises $18M Series A led by Example Ventures",
            publishedAt: "2026-06-29T12:00:00.000Z"
          }]
        };
      }
    },
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_search_1"
  });

  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 7,
    maxCandidates: 10
  });

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].nameEn, "Delta AI");
  assert.equal(result.candidates[0].sourceUrl, "https://techcrunch.com/delta-ai-series-a");
  assert.equal(result.candidates[0].discoverySourceId, "us-company-discovery-search");
  assert.equal(result.sourceResults.at(-1).type, "search");
  assert.equal(result.sourceResults.at(-1).sourceTier, "tier2");
  assert.equal(result.sourceResults.at(-1).candidates, 1);
});

test("discovery search keeps undated results by default because queries carry lookback", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => "<rss><channel></channel></rss>"
    }),
    searchPort: {
      search: async () => ({
        pages: [{
          title: "Nova AI raises $22M Series A led by Example Ventures",
          url: "https://example.com/nova-ai-series-a",
          searchSummary: "Nova AI raises $22M Series A led by Example Ventures"
        }]
      })
    },
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_undated_search"
  });

  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 7,
    maxCandidates: 10
  });

  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].nameEn, "Nova AI");
  assert.equal(result.sourceResults.at(-1).fundingItems, 1);
});

test("discovery search can require explicit published dates when configured", async () => {
  const service = createUsCompanyDiscoveryService({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => "<rss><channel></channel></rss>"
    }),
    searchPort: {
      search: async () => ({
        pages: [{
          title: "Nova AI raises $22M Series A led by Example Ventures",
          url: "https://example.com/nova-ai-series-a",
          searchSummary: "Nova AI raises $22M Series A led by Example Ventures"
        }]
      })
    },
    now: () => "2026-06-30T00:00:00.000Z",
    id: () => "candidate_undated_search"
  });

  const result = await service.discover({
    sources: [{ id: "source", label: "Source", type: "rss", url: "https://example.com/feed", sourceStrength: "strong" }],
    lookbackDays: 7,
    maxCandidates: 10,
    discoverySearchRequirePublishedAt: "1"
  });

  assert.equal(result.candidates.length, 0);
  assert.equal(result.sourceResults.at(-1).fundingItems, 0);
});
