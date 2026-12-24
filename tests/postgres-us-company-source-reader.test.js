"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresUsCompanySourceReader
} = require("../storage/postgres/us-company/postgres-us-company-source-reader.js");

test("US company source reader reads and maps one company's sources", async () => {
  let capturedParams = null;
  const reader = createPostgresUsCompanySourceReader({
    query: async (_sql, params) => {
      capturedParams = params;
      return {
        rows: [{
          id: "source_1",
          company_id: "us_1",
          title: "Product",
          url: "https://example.com/product",
          source_type: "official",
          data: { translatedFromUrl: "https://example.com/original" },
          created_at: "2026-07-18T00:00:00.000Z"
        }]
      };
    }
  });

  const sources = await reader.readUsCompanySources("us_1");

  assert.deepEqual(capturedParams, ["us_1"]);
  assert.equal(sources[0].companyId, "us_1");
  assert.equal(sources[0].translatedFromUrl, "https://example.com/original");
  assert.deepEqual(await reader.readUsCompanySources(""), []);
});

test("US company source reader deduplicates company ids for bulk reads", async () => {
  let capturedParams = null;
  const reader = createPostgresUsCompanySourceReader({
    query: async (_sql, params) => {
      capturedParams = params;
      return { rows: [] };
    }
  });

  await reader.readUsCompanySourcesByCompanyIds(["us_1", "us_2", "us_1", ""]);

  assert.deepEqual(capturedParams, [["us_1", "us_2"]]);
  assert.deepEqual(await reader.readUsCompanySourcesByCompanyIds([]), []);
});

test("US company source reader hides duplicate canonical URLs within the same company", async () => {
  const reader = createPostgresUsCompanySourceReader({
    query: async () => ({
      rows: [{
        id: "source_1",
        company_id: "us_1",
        title: "Othello",
        url: "https://www.othello.ai/?utm_source=radar",
        data: {},
        created_at: "2026-08-06T00:00:00.000Z"
      }, {
        id: "source_2",
        company_id: "us_1",
        title: "Othello duplicate",
        url: "https://www.othello.ai/",
        data: {},
        created_at: "2026-08-06T00:01:00.000Z"
      }, {
        id: "source_3",
        company_id: "us_2",
        title: "Another Othello",
        url: "https://www.othello.ai/",
        data: {},
        created_at: "2026-08-06T00:02:00.000Z"
      }]
    })
  });

  const sources = await reader.readUsCompanySourcesByCompanyIds(["us_1", "us_2"]);

  assert.deepEqual(sources.map((source) => source.id), ["source_1", "source_3"]);
});
