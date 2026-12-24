"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const benchmark = require("./fixtures/wiki-search-ranking-benchmark.json");

const { createWikiSearchService } = require("../entry/wiki-search-service.js");

for (const fixture of benchmark.cases) {
  test(`wiki search ranking benchmark: ${fixture.id}`, async () => {
    const service = createWikiSearchService({
      postgresWikiStore: {
        searchEntriesByText: async () => fixture.textEntries,
        readUsCompanyRecords: async () => fixture.usRecords,
        readEntriesByNames: async () => fixture.hydratedEntries,
        readSourcesByIds: async () => []
      },
      embeddingService: {
        embedTexts: async () => [[1, 0]]
      },
      vectorStore: {
        isEnabled: () => true,
        search: async () => fixture.vectorRows
      }
    });

    const result = await service.searchWikiEntries({
      query: fixture.query,
      limit: fixture.limit
    });

    assert.deepEqual(
      result.results.map((item) => item.title),
      fixture.expectedOrder
    );
    assert.ok(result.results.every((item) => item.scoreKind === "rrf"));
  });
}
