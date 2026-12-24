"use strict";

const { z } = require("zod/v4");
const { Result } = require("../shared/result.js");

function registerMcpResearchTools(server, service, actor, toolResult) {
  const id = z.string().regex(/^(entry|us_company):.{1,200}$/u);
  const limit = z.number().int().min(1).max(50).default(20);
  const library = z.enum(["entry", "us_company"]).optional();
  const page = { limit, after: z.string().max(250).optional() };
  const window = { start_date: z.string().max(10), end_date: z.string().max(10), library };
  const rows = z.array(z.record(z.string(), z.unknown()));
  const paged = { results: rows, has_more: z.boolean(), next_cursor: z.string().nullable() };
  const outputs = {
    searchEntities: { ...paged, consistency: z.string() },
    batchFetch: { results: rows, text_character_budget: z.number() },
    getCompany: { id: z.string(), title: z.string(), url: z.string(), library: z.string(),
      summary: z.string(), company_intro: z.string(), sections: z.record(z.string(), z.string()),
      updated_at: z.string().nullable(), truncated: z.boolean(), note: z.string() },
    getEvidence: { id: z.string(), sources: rows, has_more: z.boolean(), note: z.string() },
    listReports: { ...paged, consistency: z.string() },
    listFinancingEvents: { ...paged, coverage: z.string() },
    aggregateFinancing: { rounds: rows, event_count: z.number(), amount_total: z.null(), amount_note: z.string(), coverage: z.string() },
    getRelatedCompanies: { results: rows, note: z.string() }
  };
  const definitions = [
    ["search_entities", "searchEntities", "List published entities by title/summary keywords, exact type and library. Live keyset pagination; pass next_cursor as after.",
      { ...page, query: z.string().max(300).optional(), type: z.string().max(40).optional(), library }],
    ["batch_fetch", "batchFetch", "Read 1–20 published documents with per-item errors and a shared 120000-character text budget.",
      { ids: z.array(id).min(1).max(20) }],
    ["get_company", "getCompany", "Read published company presentation sections, including financing history where available. No new research is generated.", { id }],
    ["get_evidence", "getEvidence", "Read source references for a published document. Does not expose uploaded source bodies or internal paths.",
      { id, limit: z.number().int().min(1).max(20).default(10) }],
    ["list_reports", "listReports", "List published financing reports stored as Wiki entries. Excludes unpublished reports and standalone files. Pass next_cursor as after.",
      { ...page, query: z.string().max(300).optional() }],
    ["list_financing_events", "listFinancingEvents", "List day-dated financing rounds from published funding projections, by recorded event date (not necessarily announcement date). Excludes legacy unstructured records; live pagination, not market-wide coverage. Pass next_cursor as after.",
      { ...window, ...page }],
    ["aggregate_financing", "aggregateFinancing", "Count the same published financing projection records by round. Monetary totals are unavailable; never treats undisclosed amounts as zero.", window],
    ["get_related_companies", "getRelatedCompanies", "Find published similar companies. Similarity alone does not establish competition or supply-chain relationships.",
      { id, limit: z.number().int().min(1).max(10).default(5) }]
  ];
  for (const [name, method, description, inputSchema] of definitions) {
    server.registerTool(name, { description, inputSchema,
      outputSchema: outputs[method],
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    }, async input => toolResult(await service[method](input, actor)
      .catch(() => Result.fail("Research lookup temporarily unavailable; retry later."))));
  }
}

module.exports = { registerMcpResearchTools };
