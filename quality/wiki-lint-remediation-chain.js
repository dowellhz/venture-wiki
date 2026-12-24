"use strict";
const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");

const REMEDIATION_RETRY_LIMIT = 3;
const REMEDIATION_DURATION_MS = 86400000;
const REMEDIATION_RETRY_DELAY_MS = 300000;
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function remediationChainKey({ entryId, findingId, targetField }) {
  return `lint-remediation-chain-v1:${digest([entryId, findingId, targetField])}`;
}
function remediationJobId({ entryId, findingId, targetField, lineageTargetField, businessTaskId, attempt }) {
  return `job_lint_repair_${digest([entryId, findingId, lineageTargetField || targetField, businessTaskId, attempt])}`;
}
function validateRemediationChain({ jobId, payload: p = {}, chain }) {
  if (!p || typeof p !== "object" || chain?.migratedToField || chain?.migratedToChainKey) return invalid();
  if (!hasValidMigration(p, chain) || !hasValidChainIdentity(jobId, p, chain)) return invalid();
  const startedAt = canonicalTime(chain.startedAt);
  const deadline = canonicalTime(chain.retryDeadline);
  const notBefore = p.attempt === 1 && p.notBefore === "" ? startedAt : canonicalTime(p.notBefore);
  if (!hasValidRetryWindow({ p, startedAt, deadline, notBefore })) return invalid();
  return Result.ok({ startedAt, deadline, notBefore });
}
function hasValidMigration(p, chain) {
  if (!p.lineageTargetField && !chain?.lineageTargetField && !chain?.targetMigration) return true;
  const migration = chain?.targetMigration;
  return p.targetField === "sections.CEO" && p.lineageTargetField === "sections.创始团队"
    && chain?.lineageTargetField === p.lineageTargetField && migration?.from === p.lineageTargetField
    && migration?.to === p.targetField && Number.isSafeInteger(migration.afterAttempt) && migration.afterAttempt >= 1
    && migration.afterAttempt < p.attempt
    && migration.previousHeadJobId === remediationJobId({ ...p, attempt: migration.afterAttempt });
}
function hasValidChainIdentity(jobId, p, chain) {
  const requiredStrings = [p.entryId, p.findingId, p.targetField, p.businessTaskId];
  return chain?.version === 1 && requiredStrings.every(value => typeof value === "string" && value.trim())
    && /^[a-f0-9]{64}$/.test(p.inputRevision || "") && Number.isSafeInteger(p.attempt) && p.attempt >= 1
    && p.attempt === chain.attempt && Number.isSafeInteger(chain.retryLimit) && chain.retryLimit >= p.attempt
    && chain.retryLimit <= REMEDIATION_RETRY_LIMIT && p.retryLimit === chain.retryLimit
    && p.retryDeadline === chain.retryDeadline && p.inputRevision === chain.inputRevision && p.notBefore === chain.notBefore
    && chain.entryId === p.entryId && chain.findingId === p.findingId && chain.targetField === p.targetField
    && chain.businessTaskId === p.businessTaskId && chain.headJobId === jobId && jobId === remediationJobId(p)
    && chain.rootJobId === remediationJobId({ ...p, attempt: 1 })
    && p.retryOfJobId === (p.attempt === 1 ? "" : remediationJobId({ ...p, attempt: p.attempt - 1 }));
}
function hasValidRetryWindow({ p, startedAt, deadline, notBefore }) {
  return Number.isFinite(startedAt) && Number.isFinite(deadline) && Number.isFinite(notBefore)
    && deadline > startedAt && deadline - startedAt <= REMEDIATION_DURATION_MS
    && notBefore >= startedAt && notBefore < deadline && (p.attempt !== 1 || p.notBefore === "");
}
function validateRemediationMigrationOrigin(chain, origin) {
  if (!chain?.lineageTargetField || origin?.version !== 1 || origin.targetField !== chain.lineageTargetField
    || origin.migratedToField !== chain.targetField || origin.migratedToChainKey !== remediationChainKey(chain)
    || origin.headJobId !== chain.targetMigration?.previousHeadJobId || origin.attempt !== chain.targetMigration?.afterAttempt
    || ["entryId", "findingId", "businessTaskId", "rootJobId", "startedAt", "retryLimit", "retryDeadline"].some(key => origin[key] !== chain[key])) return invalid();
  return Result.ok();
}
function canonicalTime(value) {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(at) && new Date(at).toISOString() === value ? at : NaN;
}
function invalid() { return Result.fail("修复执行与固定重试链不一致", { code: "REMEDIATION_HISTORY_REQUIRED", retryable: false }); }
module.exports = { remediationChainKey, remediationJobId, validateRemediationChain, validateRemediationMigrationOrigin,
  REMEDIATION_RETRY_LIMIT, REMEDIATION_DURATION_MS, REMEDIATION_RETRY_DELAY_MS };
