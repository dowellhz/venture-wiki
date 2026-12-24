"use strict";

const { EntryReadRepositoryPort } = require("../../core/ports/entry-read-repository-port.js");

class PostgresEntryReadRepository extends EntryReadRepositoryPort {
  constructor({ query } = {}) {
    super();
    if (typeof query !== "function") throw new Error("query is required");
    this.query = query;
  }

  async findById(id) {
    const result = await this.query(`
      SELECT id, title, entry_type, status, data, updated_at
      FROM wiki_entries
      WHERE id = $1
      LIMIT 1
    `, [String(id || "").trim()]);
    const row = result?.rows?.[0];
    if (!row) return null;
    return toEntryDto(row);
  }

  async findSummaries(filter = {}) {
    const type = String(filter.type || "").trim();
    const result = type
      ? await this.query(`
          SELECT id, title, entry_type, status, updated_at
          FROM wiki_entries
          WHERE entry_type = $1
          ORDER BY title, id
        `, [type])
      : await this.query(`
          SELECT id, title, entry_type, status, updated_at
          FROM wiki_entries
          ORDER BY title, id
        `, []);
    return (result?.rows || []).map(toEntrySummaryDto);
  }
}

function toEntryDto(row = {}) {
  return {
    ...(row.data || {}),
    id: row.id || row.data?.id || "",
    title: row.title || row.data?.title || "",
    type: row.entry_type || row.data?.type || "",
    status: row.status || row.data?.status || "",
    updatedAt: normalizeTimestamp(row.updated_at || row.data?.updatedAt || "")
  };
}

function toEntrySummaryDto(row = {}) {
  return {
    id: row.id || "",
    title: row.title || "",
    type: row.entry_type || "",
    status: row.status || "",
    updatedAt: normalizeTimestamp(row.updated_at || "")
  };
}

function normalizeTimestamp(value) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

module.exports = { PostgresEntryReadRepository };
