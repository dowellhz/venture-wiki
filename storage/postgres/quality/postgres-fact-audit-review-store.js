"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresFactAuditReviewStore({ withClient }) {
  async function commitFactAuditFindingReview({ findingId, expected, transition } = {}) {
    if (typeof findingId !== "string" || !findingId.startsWith("lint_fact_audit_") || !expected || typeof transition !== "function") return conflict();
    return withClient(client => withTransaction(client, async tx => {
      const row = (await tx.query("SELECT data FROM wiki_lint_findings WHERE id=$1 FOR UPDATE", [findingId])).rows?.[0];
      const finding = row?.data;
      const version = finding?.detail?.auditProjection;
      if (!finding || finding.id !== findingId || version?.jobId !== expected.jobId
        || version?.inputRevision !== expected.inputRevision || (version.reviewVersion ?? 0) !== expected.reviewVersion) return conflict();
      const result = transition(finding);
      if (!result?.ok) return result || conflict();
      const updated = await tx.query("UPDATE wiki_lint_findings SET status=$2,updated_at=$3,data=$4::jsonb WHERE id=$1 RETURNING data",
        [findingId, result.finding.status, result.finding.updatedAt, JSON.stringify(result.finding)]);
      return updated.rows?.length ? Result.ok({ finding: updated.rows[0].data }) : conflict();
    }));
  }
  return { commitFactAuditFindingReview };
}
function conflict() { return Result.fail("审计发现已变化或不存在，请刷新后处理", { code: "FACT_AUDIT_REVIEW_CONFLICT" }); }
module.exports = { createPostgresFactAuditReviewStore };
