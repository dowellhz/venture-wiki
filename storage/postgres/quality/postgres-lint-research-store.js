"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresLintResearchStore({ withClient }) {
  async function commitLintFindingResearch({ findingId, expectedFinding, research, updatedAt } = {}) {
    if (typeof findingId !== "string" || !findingId || findingId.length > 1024
      || !expectedFinding || typeof expectedFinding !== "object" || Array.isArray(expectedFinding)
      || expectedFinding.id !== findingId || !research || typeof research !== "object" || Array.isArray(research)
      || !Number.isFinite(Date.parse(updatedAt || ""))) {
      return Result.fail("Invalid lint research commit", {
        code: "LINT_RESEARCH_COMMIT_INVALID", retryable: false
      });
    }
    const next = { ...expectedFinding, status: "awaiting_review", updatedAt,
      detail: { ...(expectedFinding.detail || {}), research } };
    return withClient(client => withTransaction(client, async tx => {
      const saved = await tx.query(`UPDATE wiki_lint_findings
        SET status='awaiting_review',updated_at=$3::timestamptz,data=$4::jsonb
        WHERE id=$1 AND data=$2::jsonb AND status=$2::jsonb->>'status'
        RETURNING data`, [findingId, JSON.stringify(expectedFinding), updatedAt, JSON.stringify(next)]);
      if (saved.rows.length !== 1) return Result.fail("清洗问题已变化，请查看已保留的补检索草稿", {
        code: "LINT_RESEARCH_INPUT_CONFLICT", retryable: false
      });
      return Result.ok({ finding: saved.rows[0].data, committed: true });
    }));
  }
  return { commitLintFindingResearch };
}

module.exports = { createPostgresLintResearchStore };
