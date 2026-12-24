"use strict";
// Only findings whose repair has been saved await this review. Audit projections
// are maintained separately by the fact audit result writer.
function semanticFindingPredicate(alias = "finding") {
  return `${alias}.target_type='entry' AND ${alias}.target_id=$1 AND ${alias}.status='open'
    AND left(${alias}.id,16) <> 'lint_fact_audit_'
    AND ${alias}.category IN ('thin_ceo_profile','stale_claim','cross_page_contradiction')
    AND ${alias}.data #>> '{detail,remediationApplied,requiresReaudit}'='true'
    AND (${alias}.data #> '{detail,auditProjection}' IS NULL OR ${alias}.data #> '{detail,auditProjection}'='null'::jsonb)`;
}
async function readSemanticReviewFindings(client, entryId, { lock = false } = {}) {
  const result = await client.query(`SELECT finding.id,finding.data FROM wiki_lint_findings finding
    WHERE ${semanticFindingPredicate()} ORDER BY finding.id COLLATE "C" LIMIT 51${lock ? " FOR UPDATE" : ""}`, [entryId]);
  return validateSemanticFindingRows(result.rows, entryId);
}
function validateSemanticFindingRows(rows, entryId) {
  const findings = rows.map(row => {
    const value = row.data;
    if (!value || row.id !== value.id || value.targetType !== "entry" || value.targetId !== entryId
      || value.status !== "open" || value.detail?.remediationApplied?.requiresReaudit !== true
      || !["thin_ceo_profile", "stale_claim", "cross_page_contradiction"].includes(value.category)) throw new Error("语义复检问题投影不一致");
    return value;
  });
  if (findings.length > 50) throw new Error("语义复检问题超限，不能截断后标记整体验收通过");
  return findings;
}
async function writeSemanticReviewFindings(client, findings) {
  for (const finding of findings) {
    const result = await client.query("UPDATE wiki_lint_findings SET status=$2,updated_at=$3,data=$4::jsonb WHERE id=$1 RETURNING id",
      [finding.id, finding.status, finding.updatedAt, JSON.stringify(finding)]);
    if (result.rows.length !== 1) throw new Error("语义复检结果保存未确认");
  }
}
module.exports = { semanticFindingPredicate, readSemanticReviewFindings, writeSemanticReviewFindings, validateSemanticFindingRows };
