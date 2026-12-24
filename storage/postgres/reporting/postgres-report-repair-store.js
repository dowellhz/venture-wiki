"use strict";

function createPostgresReportRepairStore({ query } = {}) {
  if (typeof query !== "function") throw new TypeError("query is required");

  async function listMarkdownReportLayoutRepairCandidates({ entryId = "", limit = 0 } = {}) {
    const params = [["行业", "速递"]];
    const where = ["(entry_type = ANY($1::text[]) OR data->>'renderMode' = 'markdown')"];
    const safeEntryId = String(entryId || "").trim();
    if (safeEntryId) {
      params.push(safeEntryId);
      where.push(`id = $${params.length}`);
    }
    const safeLimit = Number.isSafeInteger(Number(limit)) && Number(limit) > 0
      ? Number(limit)
      : 0;
    let limitSql = "";
    if (safeLimit) {
      params.push(safeLimit);
      limitSql = `LIMIT $${params.length}`;
    }
    const result = await query(`
      SELECT id
      FROM wiki_entries
      WHERE ${where.join(" AND ")}
      ORDER BY updated_at DESC NULLS LAST, title, id
      ${limitSql}
    `, params);
    return (result?.rows || []).map((row) => ({ id: row.id })).filter((row) => row.id);
  }

  async function findIndustryReportReferenceRepairTargets() {
    const result = await query(`
      SELECT e.id
      FROM wiki_entries e
      LEFT JOIN wiki_industry_reports r ON r.entry_id = e.id
      WHERE e.entry_type = '行业'
        AND COALESCE(e.data->>'renderMode', '') = 'markdown'
        AND (
          COALESCE(r.report_ref, '') = ''
          OR COALESCE(r.report_bytes, 0) = 0
          OR COALESCE(r.report_preview, '') = ''
        )
      ORDER BY e.updated_at DESC, e.id
    `);
    return (result?.rows || []).map((row) => row.id).filter(Boolean);
  }

  return {
    listMarkdownReportLayoutRepairCandidates,
    findIndustryReportReferenceRepairTargets
  };
}

module.exports = { createPostgresReportRepairStore };
