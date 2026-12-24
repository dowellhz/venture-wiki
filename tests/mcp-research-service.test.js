"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMcpResearchService } = require("../mcp/mcp-research-service.js");
const { createMcpMemoryService } = require("../mcp/mcp-memory-service.js");

function fixture(overrides = {}) {
  const contentStore = { fetch: async (_kind, id) => id === "hidden" ? null : ({
    id, type: "公司", title: "Published", summary: "summary",
    sections: { 公司简介: "intro", 融资历史: "history" }, secret: "PRIVATE"
  }) };
  const store = { list: async () => [], evidence: async () => [], events: async () => [], aggregate: async () => [] };
  const memoryService = createMcpMemoryService({ contentStore, publicUrl: "https://wiki.example" });
  return createMcpResearchService({ contentStore, store, memoryService, publicUrl: "https://wiki.example", ...overrides });
}

test("research company and evidence reject unpublished parents and retain presentation sections", async () => {
  const service = fixture({ store: { evidence: async () => [{ id: "s", title: "source", data: {
    url: "file:///private", rawText: "PRIVATE", filePath: "PRIVATE", publicPages: [
      { url: "https://example.com", title: "public", rawText: "PRIVATE" },
      { url: "https://user:secret@example.com", title: "PRIVATE" }
    ]
  } }] } });
  assert.equal((await service.getCompany({ id: "entry:hidden" })).ok, false);
  assert.equal((await service.getEvidence({ id: "entry:hidden" })).ok, false);
  const company = await service.getCompany({ id: "entry:visible" });
  assert.deepEqual(Object.keys(company.sections), ["公司简介", "融资历史"]);
  const evidence = await service.getEvidence({ id: "entry:visible" });
  assert.equal(evidence.sources[0].url, null);
  assert.equal(evidence.sources[0].public_pages.length, 1);
  assert.doesNotMatch(JSON.stringify(evidence), /PRIVATE|secret|filePath/);
});

test("batch respects shared text budget and gives per-item failures", async () => {
  const service = fixture({ memoryService: { fetch: async ({ id }) => id.endsWith("hidden")
    ? { ok: false, error: "not published" }
    : { ok: true, id, text: "x".repeat(60000), metadata: {} } } });
  const result = await service.batchFetch({ ids: ["entry:hidden", "entry:a", "entry:b", "entry:c"] });
  assert.equal(result.results[0].error, "not published");
  assert.equal(result.results[3].error.includes("budget"), true);
  assert.equal(result.results.reduce((sum, item) => sum + (item.text?.length || 0), 0), 120000);
  assert.equal((await service.batchFetch({ ids: Array(21).fill("entry:a") })).ok, false);
});

test("catalog uses keyset cursor; report list applies published report marker filter", async () => {
  const calls = [];
  const service = fixture({ store: { list: async input => {
    calls.push(input);
    return [{ resource_id: "entry:a", title: "A" }, { resource_id: "entry:b", title: "B" }];
  } } });
  const page = await service.searchEntities({ limit: 1 });
  assert.equal(page.has_more, true);
  assert.equal(page.next_cursor, "entry:a");
  await service.listReports({ after: page.next_cursor, limit: 1 });
  assert.equal(calls[1].reports, true);
  assert.equal(calls[1].type, "速递");
});

test("financing validates date windows, preserves unknown amounts and reports count-only aggregate", async () => {
  const service = fixture({ store: {
    events: async () => [{ event_id: "entry:a:1", company_id: "entry:a", title: "A", event: { date: "2026-09-01", round: "A" } }],
    aggregate: async () => [{ round: "A", event_count: 2, company_count: 1 }]
  } });
  assert.equal((await service.listFinancingEvents({ start_date: "2026-02-30", end_date: "2026-09-01" })).ok, false);
  assert.equal((await service.aggregateFinancing({ start_date: "2026-09-02", end_date: "2026-09-01" })).ok, false);
  const input = { start_date: "2026-09-01", end_date: "2026-09-02" };
  assert.equal((await service.listFinancingEvents(input)).results[0].amount_text, null);
  const stats = await service.aggregateFinancing(input);
  assert.equal(stats.event_count, 2);
  assert.equal(stats.amount_total, null);
  assert.match(stats.coverage, /not guaranteed announcement/);
});

test("similarity rechecks publication on every returned company", async () => {
  const service = fixture({ findRelated: async () => ({ ok: true, items: [
    { company: { id: "hidden" } }, { company: { id: "visible" }, evidence: "PRIVATE" }
  ] }) });
  const result = await service.getRelatedCompanies({ id: "us_company:target" });
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].id, "us_company:visible");
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|hidden/);
});

test("batch retains successful documents when one storage read throws", async () => {
  const service = fixture({ memoryService: { fetch: async ({ id }) => {
    if (id === "entry:bad") throw new Error("PRIVATE database connection");
    return { ok: true, id, text: "saved", metadata: {} };
  } } });
  const result = await service.batchFetch({ ids: ["entry:bad", "entry:good"] });
  assert.match(result.results[0].error, /temporarily unavailable/);
  assert.equal(result.results[1].text, "saved");
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
});

test("company fields strip internal keys and mark clipped presentation content", async () => {
  const service = fixture({ contentStore: { fetch: async () => ({
    id: "a", title: "A", type: "公司", summary: "s".repeat(7000),
    sections: { internalTrace: "PRIVATE", 公司简介: { text: "public", rawText: "PRIVATE" }, 融资历史: "x".repeat(70000) }
  }) } });
  const result = await service.getCompany({ id: "entry:a" });
  assert.equal(result.truncated, true);
  assert.equal(result.summary.length, 6000);
  assert.ok(Object.values(result.sections).join("").length <= 60000);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|internalTrace/);
});
