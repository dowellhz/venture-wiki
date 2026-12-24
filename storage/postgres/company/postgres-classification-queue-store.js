const { lockClassificationQueue } = require("./postgres-classification-retention.js");
"use strict";
const { createHash } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { insertClassificationJob } = require("./postgres-classification-retry-store.js");

function createPostgresClassificationQueueStore({ withClient, mapJobRow }) {
  async function enqueueClassificationJob(requested, { decideRetry } = {}) {
    if (!requested?.id || requested.type !== "company-directory-classification" || !requested.payload?.entryId
      || !requested.payload.sourceSignature || typeof decideRetry !== "function") return historyUnavailable();
    const key = classificationChainKey(requested.payload.entryId, requested.payload.sourceSignature);
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      await lockClassificationQueue(tx);
      await tx.query("INSERT INTO wiki_app_state (key,value) VALUES ($1,'{}'::jsonb) ON CONFLICT (key) DO NOTHING", [key]);
      const record = (await tx.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [key])).rows?.[0]?.value;
      if (!record) return rollback(historyUnavailable());
      if (!record.rootJobId) {
        // Missing historical identity is not proof that no previous attempt consumed resources.
        const legacy = await tx.query(`SELECT id FROM wiki_jobs WHERE job_type='company-directory-classification'
          AND payload->>'entryId'=$1 AND (payload->>'sourceSignature'=$2 OR COALESCE(payload->>'sourceSignature','')='') LIMIT 1`,
        [requested.payload.entryId, requested.payload.sourceSignature]);
        if (legacy.rows?.length) return rollback(historyUnavailable());
        const created = await insertClassificationJob(tx, requested, mapJobRow);
        if (!created.ok || created.duplicate) return rollback(historyUnavailable());
        await tx.query("UPDATE wiki_app_state SET value=$2::jsonb WHERE key=$1", [key, JSON.stringify({
          version: 1, rootJobId: requested.id, entryId: requested.payload.entryId, sourceSignature: requested.payload.sourceSignature
        })]);
        return created;
      }
      if (record.version !== 1 || record.entryId !== requested.payload.entryId
        || record.sourceSignature !== requested.payload.sourceSignature) return rollback(historyUnavailable());
      let currentId = record.rootJobId;
      // Defensive bound only: domain retry limits remain authoritative and can be lower.
      for (let depth = 0; depth < 100; depth++) {
        const row = (await tx.query("SELECT * FROM wiki_jobs WHERE id=$1 FOR UPDATE", [currentId])).rows?.[0];
        if (!row || row.job_type !== requested.type || row.payload?.entryId !== requested.payload.entryId) return rollback(historyUnavailable());
        const children = (await tx.query(`SELECT id FROM wiki_jobs WHERE job_type='company-directory-classification'
          AND payload->>'retryOfJobId'=$1 ORDER BY id LIMIT 2`, [currentId])).rows || [];
        if (children.length > 1) return rollback(historyUnavailable());
        if (children.length) { currentId = children[0].id; continue; }
        const job = mapJobRow(row);
        if (["queued", "running"].includes(job.status)) return Result.ok({ allowed: true, queued: false, duplicate: true, job });
        if (!["failed", "cancelled", "completed"].includes(job.status)) return rollback(historyUnavailable());
        const at = new Date((await tx.query("SELECT clock_timestamp() AS at")).rows[0].at).toISOString();
        const decision = decideRetry(job, at);
        if (!decision?.ok) return rollback(decision || historyUnavailable());
        if (decision.allowed === false) {
          return Result.ok({ ...decision, queued: false, status: "retry_exhausted", job });
        }
        const child = decision.job;
        if (decision.allowed !== true || child?.payload?.retryOfJobId !== job.id
          || child.payload.entryId !== requested.payload.entryId) return rollback(historyUnavailable());
        const saved = await insertClassificationJob(tx, child, mapJobRow);
        return saved.ok ? saved : rollback(saved);
      }
      return rollback(historyUnavailable());
    }));
  }
  return { enqueueClassificationJob };
}
function historyUnavailable() {
  return Result.fail("分类历史链缺失或不一致，需要核验后恢复，不能重新授予首次尝试", { code: "CLASSIFICATION_HISTORY_RECONCILIATION_REQUIRED" });
}
function classificationChainKey(entryId, sourceSignature) {
  return `company-classification-chain-v1:${createHash("sha256").update(JSON.stringify([entryId, sourceSignature])).digest("hex")}`;
}
module.exports = { createPostgresClassificationQueueStore, classificationChainKey };
