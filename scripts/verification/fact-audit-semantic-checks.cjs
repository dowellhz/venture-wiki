"use strict";
const assert = require("node:assert/strict");
const { createPostgresFactAuditStore } = require("../../storage/postgres/quality/postgres-fact-audit-store.js");
const { createPostgresRadarModelBudgetStore } = require("../../storage/postgres/radar/postgres-radar-model-budget-store.js");
const { createServerRadarModelBudgetRuntime } = require("../../server/server-radar-model-budget-runtime.js");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { createWikiLintFactAuditRuntime } = require("../wiki-lint-fact-audit-runtime.js");
const { createWikiLintAiReviewService } = require("../../quality/wiki-lint-ai-review-service.js");
const { decideFactAuditQueueAction } = require("../../quality/wiki-lint-fact-audit-queue-policy.js");
async function verifySemanticFactAudit({ query, withClient }) {
  const entryId = "semantic-audit-entry", sourceId = "semantic-audit-source";
  const entry = { id: entryId, type: "公司", status: "已发布", summary: "原正文保持", sourceIds: [sourceId], companyIntroData: { basicInfo: { CEO: "Alice" } } };
  const source = { id: sourceId, parsedText: "Alice 是 CEO，曾任研发经理。2026年公司完成新产品交付。" };
  const findings = ["thin_ceo_profile", "stale_claim", "cross_page_contradiction"].map((category, i) => ({
    id: `semantic-finding-${i}`, targetType: "entry", targetId: entryId, category, status: "open", message: `问题${i}`,
    detail: { remediationApplied: { executionId: `repair-${i}`, requiresReaudit: true } } }));
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId, JSON.stringify(entry)]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ($1,$2::jsonb)", [sourceId, JSON.stringify(source)]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
    [entryId, JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: "semantic-original-budget" })]);
  for (const finding of findings) await query(`INSERT INTO wiki_lint_findings (id,target_type,target_id,category,status,data)
    VALUES ($1,'entry',$2,$3,'open',$4::jsonb)`, [finding.id, entryId, finding.category, JSON.stringify(finding)]);
  const ledgerKey = "radar-model-budget-v1:semantic-original-budget";
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints (task_id,namespace,owner_type,owner_id,status,design_version,revision,data)
    VALUES ($1,'radar-model-budget-v1','radar_candidate',$2,'running','1',1,$3::jsonb)`, [ledgerKey, entryId, JSON.stringify({
    version: 1, taskId: "semantic-original-budget", limits: { maxCalls: 1, maxTokens: 100000, maxDurationMs: 600000 },
    startedAt: Date.now(), calls: [], requestOutputTokenLimit: 512 })]);
  const readLedger = async () => (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [ledgerKey])).rows[0].data;
  const budgetRuntime = createServerRadarModelBudgetRuntime({ ...createPostgresRadarModelBudgetStore({ withClient }), isEnabled: () => true });
  let expireAfterWrite = false, modifyBeforeCommit = false;
  const auditStore = createPostgresFactAuditStore({ withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (expireAfterWrite && sql.startsWith("UPDATE wiki_lint_findings SET status=$2,updated_at=$3")) {
      await client.query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [jobId]);
    }
    return result;
  } })) });
  const jobs = createPostgresJobStore({ query, withClient, getPool: async () => ({ query }), ensureSchema: async () => {} });
  const enqueue = () => jobs.enqueueFactAuditJob(entryId, { decideNext: decideFactAuditQueueAction });
  const root = (await enqueue()).job;
  const jobId = root.id;
  let claimed = await jobs.claimJob(jobId, { expectedVersion: root.version, leaseId: "semantic-owner" });
  let persisted = claimed, calls = 0;
  const context = () => ({ executionLease: { jobId, leaseId: "semantic-owner" }, checkpointData: structuredClone(persisted.checkpoint || {}),
    checkpoint: async patch => {
      persisted = await jobs.upsertJob({ ...persisted, checkpoint: { ...persisted.checkpoint, ...patch } });
      assert.equal(persisted.conflict, undefined); return { ok: true };
    } });
  const aiReviewService = createWikiLintAiReviewService({ getModelConfig: () => ({ apiKey: "fixture", model: "fixture" }),
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ reviews: [{
      entryId, hasConflict: false, conflicts: [], findingReviews: findings.map((finding, i) => ({ findingId: finding.id, category: finding.category,
        status: ["resolved", "remaining", "insufficient_evidence"][i], reason: "对照原问题和来源进行复检", evidence: [{ sourceId, quote: source.parsedText }] }))
    }] }) } }] }) }; } });
  const createRuntime = () => createWikiLintFactAuditRuntime({ aiReviewService,
    budgetRuntime,
    store: { ...auditStore, persistFactAuditReview: async payload => {
      if (modifyBeforeCommit) await query("UPDATE wiki_lint_findings SET data=jsonb_set(data,'{message}','\"concurrent edit\"'::jsonb) WHERE id=$1", [findings[0].id]);
      return auditStore.persistFactAuditReview(payload);
    } } });
  modifyBeforeCommit = true;
  assert.equal((await createRuntime().runJob({ job: claimed, context: context() })).code, "FACT_AUDIT_INPUT_CONFLICT");
  await query("UPDATE wiki_lint_findings SET data=$2::jsonb WHERE id=$1", [findings[0].id, JSON.stringify(findings[0])]);
  modifyBeforeCommit = false; expireAfterWrite = true;
  assert.equal((await createRuntime().runJob({ job: claimed, context: context() })).code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(await auditStore.readFactAuditResult(jobId), null);
  for (const finding of findings) assert.deepEqual((await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [finding.id])).rows[0].data, finding);
  expireAfterWrite = false;
  const result = await createRuntime().runJob({ job: claimed, context: context() });
  assert.equal(result.ok, true);
  assert.equal(calls, 1); assert.equal((await readLedger()).calls.length, 1);
  const readFinding = async id => (await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [id])).rows[0].data;
  assert.equal((await readFinding(findings[0].id)).status, "resolved");
  assert.equal((await readFinding(findings[1].id)).detail.remediationApplied.requiresReaudit, false);
  assert.equal((await readFinding(findings[2].id)).detail.remediationApplied.requiresReaudit, true);
  const replay = await createRuntime().runJob({ job: claimed, context: context() });
  assert.equal(replay.duplicate, true); assert.equal(calls, 1); assert.equal((await readLedger()).calls.length, 1);
  assert.equal((await jobs.finalizeJob({ ...persisted, status: "completed", result })).status, "completed");
  assert.equal((await enqueue()).reason, "completed", "the review's own finding updates must not enqueue another audit");
  await query("UPDATE wiki_lint_findings SET data=jsonb_set(data,'{detail,remediationApplied,requiresReaudit}','true'::jsonb) WHERE id=$1", [findings[1].id]);
  const next = await enqueue();
  assert.equal(next.job.payload.attempt, 2);
  assert.equal(next.job.payload.retryDeadline, root.payload.retryDeadline);
  assert.equal(next.job.payload.businessTaskId, root.payload.businessTaskId);
  assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [entryId])).rows[0].data, entry);
}
module.exports = { verifySemanticFactAudit };
