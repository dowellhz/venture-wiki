"use strict";

function createPostgresPaperReconciliationStore({ query } = {}) {
  if (typeof query !== "function") throw new Error("paper reconciliation query is required");

  async function listStalePaperAnalyses({
    statuses = [],
    updatedBefore,
    limit = 100
  } = {}) {
    const result = await query(`
      SELECT id, status, updated_at
      FROM industry_papers
      WHERE status = ANY($1::text[])
        AND updated_at <= $2::timestamptz
      ORDER BY updated_at ASC
      LIMIT $3
    `, [normalizeStatuses(statuses), updatedBefore, normalizeLimit(limit)]);
    return (result?.rows || []).map((row) => ({
      id: String(row.id || ""),
      status: String(row.status || ""),
      updatedAt: row.updated_at || ""
    })).filter((paper) => paper.id);
  }

  async function markPaperAnalysisFailed({
    paperId,
    expectedStatuses = [],
    updatedBefore,
    reason,
    reconciledAt
  } = {}) {
    const result = await query(`
      UPDATE industry_papers
      SET status = 'failed',
          failure_reason = $4::text,
          data = COALESCE(data, '{}'::jsonb) || jsonb_build_object(
            'reconciliation',
            jsonb_build_object('reason', $4::text, 'reconciledAt', $5::text)
          ),
          updated_at = $5::timestamptz
      WHERE id = $1
        AND status = ANY($2::text[])
        AND updated_at <= $3::timestamptz
      RETURNING id
    `, [
      String(paperId || ""),
      normalizeStatuses(expectedStatuses),
      updatedBefore,
      String(reason || ""),
      reconciledAt
    ]);
    return { ok: true, updated: Boolean(result?.rows?.[0]?.id) };
  }

  return { listStalePaperAnalyses, markPaperAnalysisFailed };
}

function normalizeStatuses(values) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
}

function normalizeLimit(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(500, parsed)) : 100;
}

module.exports = { createPostgresPaperReconciliationStore };
