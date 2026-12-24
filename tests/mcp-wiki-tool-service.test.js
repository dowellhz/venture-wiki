"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createMcpWikiToolService } = require("../mcp/mcp-wiki-tool-service.js");

function createService(overrides = {}) {
  return createMcpWikiToolService({
    searchWikiEntries: async () => ({
      ok: true,
      mode: "text",
      results: [
        { entryId: "company_1", title: "蓝海智能", type: "公司", summary: "企业摘要", score: 11, method: "text" },
        { entryId: "industry_1", title: "人工智能", type: "行业", summary: "行业摘要", score: 10, method: "text" },
        { entryId: "person_1", title: "张三", type: "人物", summary: "人物摘要", score: 9, method: "text" },
        { usCompanyId: "us_1", title: "Acme AI", type: "US公司", summary: "US summary", score: 8, method: "us-text" }
      ]
    }),
    readEntryDetail: async (id) => id === "company_1"
      ? {
          ok: true,
          entry: {
            id,
            title: "蓝海智能",
            type: "公司",
            summary: "企业摘要",
            sourceIds: ["source_1"],
            internalNote: "must not leak"
          },
          sources: [{
            id: "source_1",
            title: "公开资料",
            path: "/private/archive/source_1",
            originalPath: "/Users/private/file.pdf",
            publicPages: [{
              url: "https://example.test/report",
              title: "报告",
              rawText: "证据".repeat(4000)
            }]
          }]
        }
      : { ok: false, error: "Entry not found" },
    readUsCompanyById: async (id) => id === "us_1"
      ? { id, title: "Acme AI", type: "US公司", summary: "US summary" }
      : null,
    readUsCompanySources: async () => [{
      id: "us_source_1",
      title: "Press release",
      url: "https://acme.test/news",
      rawText: "Funding evidence"
    }],
    ...overrides
  });
}

test("MCP Wiki search tools filter domain types and expose stable resource IDs", async () => {
  const service = createService();

  const companies = await service.searchCompanies({ query: "智能", limit: 5 });
  const industries = await service.searchIndustries({ query: "智能", limit: 5 });
  const persons = await service.searchPersons({ query: "智能", limit: 5 });

  assert.equal(companies.ok, true);
  assert.deepEqual(companies.results.map((item) => [item.id, item.resourceType]), [
    ["company_1", "entry"],
    ["us_1", "us-company"]
  ]);
  assert.deepEqual(industries.results.map((item) => item.id), ["industry_1"]);
  assert.deepEqual(persons.results.map((item) => item.id), ["person_1"]);
});

test("MCP Wiki entry and evidence tools omit internal paths and bound source text", async () => {
  const service = createService();

  const entry = await service.getEntry({ entryId: "company_1" });
  const evidence = await service.getEntrySources({ entryId: "company_1" });

  assert.equal(entry.ok, true);
  assert.equal(entry.entry.title, "蓝海智能");
  assert.equal(entry.entry.internalNote, undefined);
  assert.equal(entry.entry.sourceIds, undefined);
  assert.equal(evidence.ok, true);
  assert.equal(evidence.sources[0].path, undefined);
  assert.equal(evidence.sources[0].originalPath, undefined);
  assert.equal(evidence.sources[0].publicPages[0].rawText.length, 6000);
});

test("MCP Wiki entry tools can hydrate US company records and evidence", async () => {
  const service = createService();

  const entry = await service.getEntry({ entryId: "us_1" });
  const evidence = await service.getEntrySources({ entryId: "us_1" });

  assert.equal(entry.ok, true);
  assert.equal(entry.resourceType, "us-company");
  assert.equal(entry.entry.title, "Acme AI");
  assert.equal(evidence.sources[0].rawText, "Funding evidence");
});

test("MCP Wiki service uses Result failures for invalid and missing records", async () => {
  const service = createService();

  const invalid = await service.searchWiki({ query: "x" });
  const missing = await service.getEntry({ entryId: "missing" });

  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /at least 2/);
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "Entry not found");
});
