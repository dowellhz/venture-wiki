"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createBuiltinCompanySearchService
} = require("../crawler/builtin-company-search-service.js");
const { createExternalSearchBudget } = require("../crawler/external-search-budget.js");

test("builtin company search excludes saved URLs and returns contracted fetched sources", async () => {
  const fetchedPages = [];
  const audits = [];
  const fullText = `${"Example company financing evidence. ".repeat(300)}TAIL_FACT`;
  const service = createBuiltinCompanySearchService({
    audit: { record: async (event, payload) => audits.push({ event, payload }) },
    companyMatcher: { pageMatchesCompany: () => true },
    pageFetcher: {
      fetchPublicPage: async (url) => {
        fetchedPages.push(url);
        return {
          url,
          title: "Example funding",
          text: fullText,
          rawMarkdown: fullText
        };
      }
    },
    maxCandidatePages: 2,
    minParsedTextLength: 20,
    targetUsablePages: 1,
    reportCrawlProgress: () => {},
    fetchImpl: async () => ({
      ok: true,
      text: async () => [
        '<a href="https://example.com/saved?utm_source=search">Saved</a>',
        '<a href="https://example.com/new">New</a>'
      ].join("")
    })
  });
  const budget = createExternalSearchBudget();

  const result = await service.fetch("Example", [{
    key: "funding",
    section: "融资历史",
    queryId: "funding:1",
    query: "Example financing",
    researchGroup: "financing",
    intendedFields: ["融资历史"],
    language: "en-US",
    providerRoute: "builtin-fallback"
  }], { pages: [] }, {
    externalSearchBudget: budget,
    excludedUrls: ["https://EXAMPLE.com/saved"]
  });

  assert.deepEqual(fetchedPages, ["https://example.com/new"]);
  assert.equal(result.pages[0].provider, "Builtin Crawl");
  assert.equal(result.pages[0].queryId, "funding:1");
  assert.equal(result.pages[0].researchGroup, "financing");
  assert.deepEqual(result.pages[0].intendedFields, ["融资历史"]);
  assert.equal(result.pages[0].evidenceState, "fetched_source");
  assert.equal(result.pages[0].rawText.endsWith("TAIL_FACT"), true);
  assert.equal(budget.snapshot().usage.excludedUrls, 1);
  assert.equal(budget.snapshot().usage.hydratedPages, 1);
  assert.equal(audits.at(-1).event, "company.auto_fetch");
});
