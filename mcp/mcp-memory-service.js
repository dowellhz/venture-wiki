"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const TEXT_LIMIT = 60000;

function createMcpMemoryService({ contentStore, publicUrl, appendAuditEvent }) {
  const audit = createAuditRecorder(appendAuditEvent || (async () => {}));
  function citation(kind, entry) {
    const url = new URL("/", publicUrl);
    url.searchParams.set("view", kind === "us_company" ? "us" : "wiki");
    url.searchParams.set(kind === "us_company" ? "usCompany" : "entry", entry.id);
    if (kind === "entry" && entry.type) url.searchParams.set("type", entry.type);
    return url.href;
  }
  async function search({ query } = {}, actor = "") {
    const text = String(query || "").trim();
    if (text.split(/\s+/u).length > 12) return Result.fail("Use at most 12 search keywords.");
    if (text.length < 2 || text.length > 300) return Result.fail("Use 2–300 characters of search keywords.");
    const rows = await contentStore.search(text, 12);
    const results = rows.map(row => ({
      id: `${row.resource_type}:${row.resource_id}`,
      title: row.title,
      url: citation(row.resource_type, { id: row.resource_id, type: row.type })
    }));
    await audit.record("mcp.memory.search", { actor, count: results.length });
    return Result.ok({ results });
  }
  async function fetch({ id } = {}, actor = "") {
    const match = /^(entry|us_company):(.{1,200})$/u.exec(String(id || ""));
    if (!match) return Result.fail("Document not found or not published.");
    const entry = await contentStore.fetch(match[1], match[2]);
    if (!entry) return Result.fail("Document not found or not published.");
    const text = renderPublishedText(entry);
    await audit.record("mcp.memory.fetch", { actor, entryId: entry.id });
    return Result.ok({
      id, title: entry.title, text: text.slice(0, TEXT_LIMIT), url: citation(match[1], entry),
      metadata: { type: entry.type || (match[1] === "us_company" ? "US公司" : ""),
        updatedAt: entry.updatedAt || "", truncated: text.length > TEXT_LIMIT,
        ...(text.length > TEXT_LIMIT ? { note: "Open the cited website page for the remaining content." } : {}) }
    });
  }
  return { search, fetch };
}

function renderPublishedText(entry) {
  // Project published presentation fields only; never serialize the whole record.
  const fields = ["summary", "companyIntro", "sections", "personProfile"];
  const blocks = [`# ${entry.title}`];
  for (const field of fields) {
    const text = renderValue(entry[field]);
    if (text) blocks.push(text);
  }
  return blocks.join("\n\n");
}

function renderValue(value, depth = 0) {
  if (depth > 8 || value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(item => renderValue(item, depth + 1)).filter(Boolean).join("\n\n");
  if (typeof value !== "object") return "";
  return Object.entries(value).filter(([key]) => isPresentationKey(key))
    .map(([key, item]) => `${key}: ${renderValue(item, depth + 1)}`).join("\n");
}

function isPresentationKey(key) {
  return !/^(raw|audit|prompt|checkpoint|internal|archive|filePath)/i.test(key);
}

module.exports = { createMcpMemoryService, renderPublishedText, renderValue, isPresentationKey };
