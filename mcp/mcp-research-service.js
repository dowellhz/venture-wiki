"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { renderValue, isPresentationKey } = require("./mcp-memory-service.js");

const COVERAGE = "Published company funding projections only; excludes undated/partial-date records and non-financing events. Dates are recorded event dates, not guaranteed announcement dates. No market-wide completeness claim. Live pagination, not a frozen snapshot; event IDs are record positions and may change after corrections.";
const matchId = id => /^(entry|us_company):(.{1,200})$/u.exec(String(id || ""));
const clip = (value, max = 4000) => typeof value === "string" ? value.slice(0, max) : "";

function createMcpResearchService({ store, contentStore, memoryService, publicUrl, appendAuditEvent, findRelated }) {
  const audit = createAuditRecorder(appendAuditEvent || (async () => {}));
  function citation(id) {
    const match = matchId(id);
    const url = new URL("/", publicUrl);
    url.searchParams.set("view", match?.[1] === "us_company" ? "us" : "wiki");
    url.searchParams.set(match?.[1] === "us_company" ? "usCompany" : "entry", match?.[2] || "");
    return url.href;
  }
  async function read(id) {
    const match = matchId(id);
    return match ? contentStore.fetch(match[1], match[2]) : null;
  }
  async function searchEntities(input, actor) {
    const rows = await store.list(input);
    const limit = input.limit || 20;
    const results = rows.slice(0, limit).map(row => ({
      id: row.resource_id, title: row.title, type: row.type,
      url: citation(row.resource_id), updated_at: row.updated_at
    }));
    await audit.record("mcp.research.search", { actor, count: results.length });
    return Result.ok({ results, has_more: rows.length > limit,
      next_cursor: rows.length > limit ? results.at(-1).id : null,
      consistency: "live; title/summary keyword matching; cursor is passed as after" });
  }
  async function batchFetch({ ids }, actor) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 20) return Result.fail("Supply 1–20 document IDs.");
    const results = [];
    let remaining = 120000;
    for (const id of ids) {
      if (remaining <= 0) {
        results.push({ id, error: "Response budget reached; fetch this ID separately." });
        continue;
      }
      const result = await memoryService.fetch({ id }, actor)
        .catch(() => Result.fail("Document temporarily unavailable; retry this ID separately."));
      if (!result.ok) { results.push({ id, error: result.error }); continue; }
      const { ok, ...document } = result;
      if (document.text.length > remaining) {
        document.text = document.text.slice(0, remaining);
        document.metadata = { ...document.metadata, truncated: true, note: "Batch text budget reached; fetch this ID separately." };
      }
      remaining -= document.text.length;
      results.push(document);
    }
    return Result.ok({ results, text_character_budget: 120000 });
  }
  async function getCompany({ id }, actor) {
    const entry = await read(id);
    if (!entry || (id.startsWith("entry:") && entry.type !== "公司")) return Result.fail("Published company not found.");
    // Expose presentation fields only. Preserve every section, with an explicit total budget.
    let remaining = 60000;
    const sections = {};
    let truncated = (entry.summary?.length || 0) > 6000 || (entry.companyIntro?.length || 0) > 6000;
    for (const [name, value] of Object.entries(entry.sections || {})) {
      if (!isPresentationKey(name)) continue;
      const text = renderValue(value);
      sections[clip(name, 100)] = text.slice(0, Math.max(0, remaining));
      truncated ||= text.length > remaining;
      remaining = Math.max(0, remaining - text.length);
    }
    await audit.record("mcp.research.company", { actor, entryId: entry.id });
    return Result.ok({ id, title: entry.title, url: citation(id),
      library: id.startsWith("us_company:") ? "overseas" : "wiki",
      summary: clip(entry.summary, 6000), company_intro: clip(entry.companyIntro, 6000), sections,
      updated_at: entry.updatedAt || null, truncated,
      note: "Sections contain published presentation text, not newly extracted facts. Overseas library is not a country designation." });
  }
  async function getEvidence({ id, limit = 10 }, actor) {
    if (!await read(id)) return Result.fail("Published document not found.");
    const match = matchId(id);
    const rows = await store.evidence(match[1], match[2], limit);
    // Never expose uploaded/raw source bodies merely because their parent is published.
    const sources = rows.slice(0, limit).map(row => {
      const source = row.data || {};
      return { id: row.id, title: clip(row.title, 500),
        url: publicUrlOnly(row.url || source.url || source.sourceUrl),
        public_pages: (Array.isArray(source.publicPages) ? source.publicPages : []).slice(0, 5)
          .filter(page => page && publicUrlOnly(page.url)).map(page => ({
            title: clip(page.title, 500), url: publicUrlOnly(page.url)
          })) };
    });
    await audit.record("mcp.research.evidence", { actor, entryId: match[2], count: sources.length });
    return Result.ok({ id, sources, has_more: rows.length > limit,
      note: "Source references only; raw uploads, internal paths and unpublished source text are omitted." });
  }
  async function listReports(input, actor) {
    return searchEntities({ ...input, reports: true, type: "速递", library: "entry" }, actor);
  }
  async function listFinancingEvents(input, actor) {
    if (!validWindow(input)) return Result.fail("Use valid YYYY-MM-DD start_date <= end_date.");
    const limit = input.limit || 20;
    const rows = await store.events(input);
    const results = rows.slice(0, limit).map(row => ({
      id: row.event_id, company_id: row.company_id, company_name: row.title,
      url: citation(row.company_id), date: clip(row.event.date, 10),
      round: clip(row.event.round, 150), amount_text: clip(row.event.amount, 300) || null,
      investors: clip(row.event.equityInvestors || row.event.investors, 2000),
      updated_at: row.updated_at
    }));
    await audit.record("mcp.research.financing", { actor, count: results.length });
    return Result.ok({ results, has_more: rows.length > limit,
      next_cursor: rows.length > limit ? results.at(-1).id : null, coverage: COVERAGE });
  }
  async function aggregateFinancing(input, actor) {
    if (!validWindow(input)) return Result.fail("Use valid YYYY-MM-DD start_date <= end_date.");
    const rounds = await store.aggregate(input);
    await audit.record("mcp.research.financing_aggregate", { actor });
    return Result.ok({ rounds, event_count: rounds.reduce((sum, row) => sum + Number(row.event_count), 0),
      amount_total: null, amount_note: "Amount aggregation is unavailable: textual amounts, ranges and currencies cannot be safely summed.", coverage: COVERAGE });
  }
  async function getRelatedCompanies({ id, limit = 10 }, actor) {
    const record = await read(id);
    if (!record || (id.startsWith("entry:") && record.type !== "公司")) return Result.fail("Published company not found.");
    if (!findRelated) return Result.fail("Related company service unavailable.");
    const match = matchId(id);
    const response = await findRelated(match[1], match[2], limit);
    if (!response?.ok) return Result.fail(response?.error || "Related company lookup failed.");
    const results = [];
    for (const item of (response.items || []).slice(0, limit)) {
      const relatedId = `${match[1]}:${item.company?.id || item.entryId || item.companyId || item.id}`;
      const entry = await read(relatedId);
      if (entry) results.push({ id: relatedId, title: entry.title, url: citation(relatedId) });
    }
    await audit.record("mcp.research.related", { actor, entryId: match[2], count: results.length });
    return Result.ok({ results, note: "Similarity is not proof of competition or a supply-chain relationship." });
  }
  return { searchEntities, batchFetch, getCompany, getEvidence, listReports,
    listFinancingEvents, aggregateFinancing, getRelatedCompanies };
}

function publicUrlOnly(value) {
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function validWindow(input) {
  const valid = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  return valid(input.start_date) && valid(input.end_date) && input.start_date <= input.end_date;
}

module.exports = { createMcpResearchService };
