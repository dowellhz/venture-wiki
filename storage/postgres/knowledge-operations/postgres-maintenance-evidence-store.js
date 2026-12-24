"use strict";

function createPostgresMaintenanceEvidenceStore({ query } = {}) {
  async function readMaintenanceEvidenceInputs({ entryId = "", limit = 100 } = {}) {
    const id = String(entryId || "").trim();
    const boundedLimit = Math.max(1, Math.min(500, Number(limit || 100)));
    const [versions, executions, gaps, audits] = await Promise.all([
      query(`
        SELECT id, entry_id, version_no, snapshot, diff, reason, actor, source, created_at
        FROM wiki_entry_versions
        WHERE ($1 = '' OR entry_id = $1)
        ORDER BY created_at DESC, id DESC
        LIMIT $2
      `, [id, boundedLimit]),
      query(`
        SELECT id, target_id, status, data, started_at, finished_at
        FROM wiki_lint_executions
        WHERE ($1 = '' OR target_id = $1)
        ORDER BY COALESCE(finished_at, started_at) DESC NULLS LAST, id DESC
        LIMIT $2
      `, [id, boundedLimit]),
      query(`
        SELECT *
        FROM wiki_knowledge_gap_work_items
        WHERE ($1 = '' OR entry_id = $1)
        ORDER BY updated_at DESC, id DESC
        LIMIT $2
      `, [id, boundedLimit]),
      query(`
        SELECT id, event_type, event_at, detail
        FROM wiki_audit_events
        WHERE event_type = ANY($1::text[])
          AND ($2 = '' OR detail->>'entryId' = $2)
        ORDER BY event_at DESC, id DESC
        LIMIT $3
      `, [[
        "entry.write_integrity.passed",
        "entry.write_integrity.repaired",
        "entry.write_integrity.blocked"
      ], id, boundedLimit])
    ]);
    return {
      versions: versions?.rows || [],
      executions: executions?.rows || [],
      knowledgeGaps: gaps?.rows || [],
      integrityAudits: audits?.rows || []
    };
  }

  return { readMaintenanceEvidenceInputs };
}

module.exports = {
  createPostgresMaintenanceEvidenceStore
};
