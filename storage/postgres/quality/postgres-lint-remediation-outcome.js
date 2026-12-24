"use strict";
const { Result } = require("../../../shared/result.js");
const { stableSerialize } = require("../../../shared/derived-artifact-model.js");

async function lockLintRemediationFinding(tx, expected, targetId) {
  if (!expected?.id || expected.targetType !== "entry" || expected.targetId !== targetId) return conflict();
  const row = (await tx.query("SELECT data FROM wiki_lint_findings WHERE id=$1 FOR UPDATE", [expected.id])).rows?.[0];
  return row && stableSerialize(row.data) === stableSerialize(expected) ? Result.ok() : conflict();
}
async function saveLintRemediationOutcome(tx, { finding, execution }, expected) {
  if (finding?.id !== expected.id || finding.targetId !== expected.targetId || finding.targetType !== expected.targetType
    || execution?.findingId !== expected.id || execution.targetId !== expected.targetId || !execution.id) return conflict();
  const updated = await tx.query("UPDATE wiki_lint_findings SET status=$2,updated_at=$3,data=$4::jsonb WHERE id=$1 RETURNING id",
    [finding.id, finding.status, finding.updatedAt, JSON.stringify(finding)]);
  if (!updated.rows?.length) return conflict();
  const inserted = await tx.query(`INSERT INTO wiki_lint_executions (id,status,category,target_id,started_at,finished_at,data)
    VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT (id) DO NOTHING RETURNING id`,
  [execution.id, execution.status, execution.category, execution.targetId, execution.startedAt, execution.finishedAt, JSON.stringify(execution)]);
  return inserted.rows?.length ? Result.ok() : conflict();
}
function conflict() { return Result.fail("修复发现或补丁已变化，请刷新后处理", { code: "LINT_REPAIR_FINDING_CONFLICT" }); }
module.exports = { lockLintRemediationFinding, saveLintRemediationOutcome };
