"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildCoverage,
  createMeetingSumResearchService,
  normalizeResearchPages
} = require("../meeting-sum/meeting-sum-research-service.js");

test("meeting-sum research service keeps only body-backed pages as evidence candidates", async () => {
  const service = createMeetingSumResearchService({
    searchProvider: {
      collect: async () => ({
        pages: [
          {
            url: "https://example.com/a",
            title: "正文来源",
            rawText: "星河科技融资公告正文".repeat(20),
            queryKey: "q1"
          },
          {
            url: "https://example.com/b",
            title: "仅摘要",
            searchSummary: "星河科技搜索摘要",
            queryKey: "q2"
          }
        ]
      })
    },
    now: () => "2026-07-29T00:00:00.000Z"
  });
  const result = await service.research({
    plan: {
      subject: "星河科技",
      queries: [
        { key: "q1", section: "funding", query: "星河科技 融资" },
        { key: "q2", section: "technology", query: "星河科技 技术" }
      ]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.pages[0].bodyAvailable, true);
  assert.equal(result.pages[1].bodyAvailable, false);
  assert.equal(result.coverage.find((item) => item.domain === "funding").status, "covered");
  assert.equal(result.coverage.find((item) => item.domain === "technology").status, "not_found");
});

test("meeting-sum research service returns a Result failure when provider throws", async () => {
  const service = createMeetingSumResearchService({
    searchProvider: {
      collect: async () => {
        throw new Error("search down");
      }
    }
  });
  const result = await service.research({
    plan: { subject: "星河科技", queries: [{ key: "q1", section: "company", query: "星河科技" }] }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /search down/);
});

test("meeting-sum research service handles unavailable, empty and provider failure results", async () => {
  const unavailable = createMeetingSumResearchService();
  assert.equal(unavailable.isEnabled(), false);
  assert.equal((await unavailable.research()).ok, false);

  const service = createMeetingSumResearchService({
    searchProvider: {
      collect: async () => ({
        ok: false,
        attempts: [{ query: "q" }]
      })
    }
  });
  assert.equal(service.isEnabled(), true);
  const empty = await service.research({ plan: { queries: [] } });
  assert.deepEqual(empty.pages, []);
  const failed = await service.research({
    plan: { queries: [{ key: "q", section: "company", query: "Acme" }] }
  });
  assert.equal(failed.error, "meeting-sum internet research failed");
  assert.equal(failed.attempts.length, 1);
});

test("meeting-sum research normalization deduplicates pages and marks failed coverage", () => {
  const pages = normalizeResearchPages([
    null,
    { url: "", text: "ignored" },
    {
      url: "https://example.com/a",
      rawMarkdown: "正文".repeat(100),
      sourceName: "Example",
      publishedAt: "bad",
      queryKeys: ["q1", "q1"]
    },
    {
      url: "https://example.com/a",
      text: "duplicate"
    },
    {
      url: "https://example.com/b",
      markdown: "短",
      searchSnippet: "摘要",
      matchedQueryKeys: "q2"
    }
  ], () => "2026-07-29T00:00:00.000Z");
  assert.equal(pages.length, 2);
  assert.equal(pages[0].publisher, "Example");
  assert.equal(pages[0].publishedAt, "");
  assert.deepEqual(pages[0].matchedQueryKeys, ["q1"]);
  assert.equal(pages[1].bodyAvailable, false);

  const coverage = buildCoverage([
    { key: "q1", section: "funding", query: "funding one" },
    { key: "q2", section: "technology", query: "tech one" },
    { key: "q3", section: "", query: "ignored" }
  ], pages, [{ queryKey: "q2" }, { key: "q4" }]);
  assert.equal(coverage.find((item) => item.domain === "funding").status, "covered");
  assert.equal(coverage.find((item) => item.domain === "technology").status, "search_failed");
});
