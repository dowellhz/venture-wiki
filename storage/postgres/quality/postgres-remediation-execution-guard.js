"use strict";
const { Result } = require("../../../shared/result.js");
const { remediationChainKey, validateRemediationChain, validateRemediationMigrationOrigin } = require("../../../quality/wiki-lint-remediation-chain.js");

// Caller holds the job row lock. Queue changes lock marker then this same job;
// do not take a marker row lock here in reverse order. A running job cannot advance its head.
async function checkRemediationExecutionChain(client, jobId, payload = {}) {
  const row = (await client.query("SELECT value,clock_timestamp() AS now FROM wiki_app_state WHERE key=$1",
    [remediationChainKey(payload)])).rows?.[0];
  const checked = validateRemediationChain({ jobId, payload, chain: row?.value });
  if (!checked.ok) return checked;
  let databaseNow = row.now;
  if (payload.lineageTargetField) {
    const originRow = (await client.query("SELECT value,clock_timestamp() AS now FROM wiki_app_state WHERE key=$1", [remediationChainKey({ ...payload, targetField: payload.lineageTargetField })])).rows?.[0];
    const origin = originRow?.value;
    databaseNow = originRow?.now;
    const migrated = validateRemediationMigrationOrigin(row.value, origin);
    if (!migrated.ok) return migrated;
  }
  const at = new Date(databaseNow).getTime();
  if (!Number.isFinite(at)) return Result.fail("修复执行缺少数据库时间", { code: "REMEDIATION_HISTORY_REQUIRED" });
  if (at >= checked.deadline) return Result.fail("修复任务固定时限已耗尽", { code: "REMEDIATION_DEADLINE_EXCEEDED", retryable: false });
  if (at < checked.notBefore) return Result.fail("修复任务尚未到执行时间", { code: "REMEDIATION_NOT_DUE", retryable: true });
  return Result.ok();
}
module.exports = { checkRemediationExecutionChain };
