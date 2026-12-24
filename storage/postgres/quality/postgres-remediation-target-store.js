"use strict";
function createPostgresRemediationTargetStore({ query }) {
  async function isRemediationReconciliationEnabled() {
    const result = await query("SELECT value FROM wiki_app_state WHERE key='lintConfig'");
    return result.rows?.[0]?.value?.remediationEnabled === true;
  }
  async function readRemediationTargets({ afterFindingId = "", limit = 20 } = {}) {
    if (typeof afterFindingId !== "string" || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new TypeError("Invalid remediation page");
    }
    const result = await query(`SELECT finding.id FROM wiki_lint_findings finding
      JOIN wiki_entries entry ON entry.id=finding.target_id
      WHERE finding.status='open' AND finding.data->>'status'='open' AND finding.data->>'targetType'='entry'
        AND finding.target_type='entry' AND finding.data->>'targetId'=finding.target_id
        AND entry.data->>'type'='公司' AND entry.data->>'status'='已发布'
        AND EXISTS (SELECT 1 FROM wiki_financing_radar_candidates candidate
          WHERE candidate.data->>'autoIngestEntryId'=entry.id AND candidate.workflow_outcome='published')
        AND finding.id COLLATE "C" > $1 COLLATE "C"
      ORDER BY finding.id COLLATE "C" LIMIT $2`, [afterFindingId, limit]);
    return result.rows.map(row => row.id);
  }
  async function readRemediationFinding(findingId) {
    if (typeof findingId !== "string" || !findingId) throw new TypeError("Invalid finding identity");
    const row = (await query("SELECT id,status,data FROM wiki_lint_findings WHERE id=$1", [findingId])).rows?.[0];
    if (!row) return null;
    if (row.data?.id !== row.id || row.data?.status !== row.status) throw new Error("Remediation finding projection mismatch");
    return row.data;
  }
  return { isRemediationReconciliationEnabled, readRemediationTargets, readRemediationFinding };
}
module.exports = { createPostgresRemediationTargetStore };
