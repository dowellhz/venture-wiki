"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { classificationChainKey } = require("./postgres-classification-queue-store.js");
const { lockClassificationMigration } = require("./postgres-classification-retention.js");

function createPostgresClassificationHistoryStore({ withClient, mapJobRow }) {
  async function inspectClassificationHistory(input, { planMigration } = {}) {
    if (!valid(input, planMigration)) return conflict();
    return withClient(async client => planMigration({ ...input, jobs: await readJobs(client, input, false) }));
  }
  async function migrateClassificationHistory(input, { planMigration, expectedFingerprint } = {}) {
    if (!valid(input, planMigration) || !expectedFingerprint) return conflict();
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      await lockClassificationMigration(tx);
      const key = classificationChainKey(input.entryId, input.sourceSignature);
      await tx.query("INSERT INTO wiki_app_state (key,value) VALUES ($1,'{}'::jsonb) ON CONFLICT (key) DO NOTHING", [key]);
      const current = (await tx.query("SELECT value FROM wiki_app_state WHERE key=$1 FOR UPDATE", [key])).rows?.[0]?.value;
      if (!current || (!current.rootJobId && Object.keys(current).length)) return rollback(conflict());
      const plan = planMigration({ ...input, jobs: await readJobs(tx, input, true) });
      if (!plan?.ok) return rollback(plan || conflict());
      if (plan.fingerprint !== expectedFingerprint) return rollback(conflict());
      if (current?.rootJobId) {
        return current.version === 1 && current.rootJobId === plan.rootJobId
          && current.entryId === input.entryId && current.sourceSignature === input.sourceSignature
          ? Result.ok({ migrated: false, duplicate: true, ...plan }) : rollback(conflict());
      }
      await tx.query("UPDATE wiki_app_state SET value=$2::jsonb WHERE key=$1", [key, JSON.stringify({
        version: 1, rootJobId: plan.rootJobId, entryId: input.entryId, sourceSignature: input.sourceSignature,
        migration: { fingerprint: plan.fingerprint, jobIds: plan.jobIds, historicalUsage: plan.historicalUsage, newAllowance: 0 }
      })]);
      return Result.ok({ ...plan, migrated: true, duplicate: false });
    }));
  }
  async function readJobs(client, input, lock) {
    const result = await client.query(`SELECT * FROM wiki_jobs WHERE job_type='company-directory-classification'
      AND payload->>'entryId'=$1 AND (payload->>'sourceSignature'=$2 OR COALESCE(payload->>'sourceSignature','')='')
      ORDER BY id LIMIT 101 ${lock ? "FOR UPDATE" : ""}`, [input.entryId, input.sourceSignature]);
    return (result.rows || []).map(mapJobRow);
  }
  return { inspectClassificationHistory, migrateClassificationHistory };
}
function valid(input, planner) { return input?.entryId && input?.sourceSignature && typeof planner === "function"; }
function conflict() { return Result.fail("分类历史迁移预览已变化或身份冲突", { code: "CLASSIFICATION_HISTORY_MIGRATION_CONFLICT" }); }
module.exports = { createPostgresClassificationHistoryStore };
