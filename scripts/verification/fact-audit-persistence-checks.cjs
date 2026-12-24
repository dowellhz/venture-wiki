"use strict";
const { createPostgresFactAuditReviewStore } = require("../../storage/postgres/quality/postgres-fact-audit-review-store.js");
const { reviewFactAuditFinding } = require("../../quality/wiki-lint-fact-audit-review-command.js");
const { buildFactAuditFinding } = require("../../quality/wiki-lint-fact-audit-projection.js");
const { replaceLintStateWithClient, createPostgresLintStore } = require("../../storage/postgres/postgres-lint-store.js");
const assert = require("node:assert/strict");
const { createPostgresFactAuditStore, NAMESPACE } = require("../../storage/postgres/quality/postgres-fact-audit-store.js");
async function verifyFactAuditPersistence({ query, withClient }) {
  const entryId = "audit-fence-entry";
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId,
    JSON.stringify({ id: entryId, type: "公司", status: "已发布", sourceIds: ["audit-fence-source"] })]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ('audit-fence-source',$1::jsonb)",
    [JSON.stringify({ id: "audit-fence-source", parsedText: "original evidence" })]);
  await query(`INSERT INTO wiki_jobs (id,job_type,payload,status,lease_id,lease_expires_at)
    VALUES ('audit-fence-job','wiki-lint-fact-audit',$1::jsonb,'running','owner',clock_timestamp()+interval '1 minute')`,
  [JSON.stringify({ entryId, retryDeadline: new Date(Date.now() + 60000).toISOString() })]);
  let delay = false;
  const store = createPostgresFactAuditStore({ withClient: fn => withClient(client => fn({ query: async (sql, params) => {
    const result = await client.query(sql, params);
    if (delay && sql.includes("INSERT INTO wiki_pipeline_stage_checkpoints")) await client.query("SELECT pg_sleep(0.4)");
    return result;
  } })) });
  const routing = await store.readFactAuditRouting([entryId, "missing-entry"]);
  assert.equal(routing.length, 1);
  assert.equal(routing[0].entryId, entryId);
  assert.equal(routing[0].linked, false);
  assert.deepEqual(routing[0].entry.sourceIds, ["audit-fence-source"]);
  assert.equal(routing[0].sources[0].id, "audit-fence-source");
  assert.equal(Object.hasOwn(routing[0].sources[0], "parsedText"), false);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ('audit-route-candidate',$1::jsonb,'failed')",
    [JSON.stringify({ autoIngestEntryId: entryId })]);
  assert.equal((await store.readFactAuditRouting([entryId]))[0].linked, true);
  const expectedSnapshot = await store.readFactAuditSnapshot(entryId);
  const input = { expectedSnapshot, jobId: "audit-fence-job", executionLease: { jobId: "audit-fence-job", leaseId: "owner" },
    reviews: [{ entryId, hasConflict: false, conflicts: [] }] };
  input.finding = buildFactAuditFinding(input);
  await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"changed\"'::jsonb) WHERE id='audit-fence-source'");
  assert.equal((await store.persistFactAuditReview(input)).code, "FACT_AUDIT_INPUT_CONFLICT");
  await query("UPDATE wiki_sources_core SET data=$1::jsonb WHERE id='audit-fence-source'", [JSON.stringify(expectedSnapshot.sources[0])]);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds' WHERE id='audit-fence-job'");
  delay = true;
  assert.equal((await store.persistFactAuditReview(input)).code, "JOB_EXECUTION_LEASE_LOST");
  const key = `${NAMESPACE}:audit-fence-job`;
  assert.equal((await query("SELECT task_id FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [key])).rowCount, 0);
  assert.equal((await query("SELECT id FROM wiki_lint_findings WHERE id=$1", [input.finding.id])).rowCount, 0);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '1 minute', payload=jsonb_set(payload,'{retryDeadline}',to_jsonb((clock_timestamp()+interval '200 milliseconds')::text)) WHERE id='audit-fence-job'");
  assert.equal((await store.persistFactAuditReview(input)).code, "FACT_AUDIT_DEADLINE_EXCEEDED");
  assert.equal((await query("SELECT task_id FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [key])).rowCount, 0);
  assert.equal((await query("SELECT id FROM wiki_lint_findings WHERE id=$1", [input.finding.id])).rowCount, 0);
  await query("UPDATE wiki_jobs SET payload=jsonb_set(payload,'{retryDeadline}',to_jsonb((clock_timestamp()+interval '1 minute')::text)) WHERE id='audit-fence-job'");
  delay = false;
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)",
    [input.finding.id, JSON.stringify({ ...input.finding, status: "open", detail: { auditProjection: { jobId: "prior" } } })]);
  assert.equal((await store.persistFactAuditReview(input)).ok, true);
  assert.equal((await query("SELECT status FROM wiki_lint_findings WHERE id=$1", [input.finding.id])).rows[0].status, "resolved");
  await query("UPDATE wiki_lint_findings SET status='wontfix',data=jsonb_set(data,'{status}','\"wontfix\"'::jsonb) WHERE id=$1", [input.finding.id]);
  assert.equal((await store.persistFactAuditReview(input)).duplicate, true);
  assert.equal((await query("SELECT status FROM wiki_lint_findings WHERE id=$1", [input.finding.id])).rows[0].status, "wontfix");
  await withClient(client => replaceLintStateWithClient(client, { lintFindings: [] }, { writeAppStateValueWithClient: async () => {}, dateOrNull: () => null }));
  assert.equal((await query("SELECT status FROM wiki_lint_findings WHERE id=$1", [input.finding.id])).rows[0].status, "wontfix");
  assert.equal((await store.persistFactAuditReview({ ...input, reviews: [{ entryId, hasConflict: true, conflicts: [{ field: "CEO", entryFact: "Alice", sourceFact: "Bob", sourceId: "audit-fence-source" }] }] })).code, "FACT_AUDIT_RESULT_CONFLICT");
  const row = (await query("SELECT data,status,expires_at FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [key])).rows[0];
  assert.equal(row.status, "completed");
  assert.ok(row.expires_at);
  assert.equal(row.data.reviews[0].hasConflict, false);
  assert.equal(row.data.reviewDesignVersion, "wiki-lint-fact-review-v4");
  assert.deepEqual(await store.readFactAuditResult(input.jobId), row.data);
  const reviewStore = createPostgresFactAuditReviewStore({ withClient });
  const expected = { jobId: input.jobId, inputRevision: row.data.inputRevision, reviewVersion: 0 };
  const command = (actor, expectedVersion = expected) => reviewFactAuditFinding({ findingId: input.finding.id,
    expected: expectedVersion, action: "require_review", reason: "verified evidence" }, { actor, commit: reviewStore.commitFactAuditFindingReview });
  const lintStore = createPostgresLintStore({ query });
  await query("INSERT INTO wiki_app_state (key,value) VALUES ('lintHealth',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
    [JSON.stringify({ open: 9999, awaitingReview: 9999, score: 0, contentFingerprint: "old-scan" })]);
  const beforeHealth = (await lintStore.readLintStatus({ findingsLimit: 1 })).lintHealth;
  const reviews = await Promise.all([command("reviewer-a"), command("reviewer-b")]);
  const afterHealth = (await lintStore.readLintStatus({ findingsLimit: 1 })).lintHealth;
  assert.equal(afterHealth.awaitingReview, beforeHealth.awaitingReview + 1);
  assert.equal(afterHealth.contentFingerprint, "old-scan");
  assert.equal(afterHealth.countsSource, "findings");
  assert.equal(reviews.filter(result => result.ok).length, 1);
  assert.equal(reviews.filter(result => result.code === "FACT_AUDIT_REVIEW_CONFLICT").length, 1);
  const reviewed = (await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [input.finding.id])).rows[0].data;
  assert.equal(reviewed.detail.auditProjection.reviewVersion, 1);
  assert.equal(reviewed.detail.auditReview.reason, "verified evidence");
  await withClient(client => replaceLintStateWithClient(client, { lintFindings: [{ ...input.finding, status: "resolved" }] }, { writeAppStateValueWithClient: async () => {}, dateOrNull: () => null }));
  assert.deepEqual((await query("SELECT data FROM wiki_lint_findings WHERE id=$1", [input.finding.id])).rows[0].data, reviewed);
  await query("UPDATE wiki_lint_findings SET data=jsonb_set(data,'{detail,auditProjection,jobId}','\"new-audit-job\"'::jsonb) WHERE id=$1", [input.finding.id]);
  assert.equal((await command("reviewer", { ...expected, reviewVersion: 1 })).code, "FACT_AUDIT_REVIEW_CONFLICT");
  await query("DELETE FROM wiki_entries WHERE id=$1", [entryId]);
  assert.equal((await store.persistFactAuditReview(input)).ok, false);
  // Disposable schema only: test the supported legacy fallback and pagination independently.
  await query("DELETE FROM wiki_lint_findings");
  const legacy = [{ id: "legacy-open", status: "open", severity: "warn" }, { id: "legacy-review", status: "awaiting_review", severity: "error" }];
  await query("INSERT INTO wiki_app_state (key,value) VALUES ('lintFindings',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify(legacy)]);
  const legacyStatus = await lintStore.readLintStatus({ findingsLimit: 1, findingsOffset: 1 });
  assert.equal(legacyStatus.lintFindings.length, 1);
  assert.equal(legacyStatus.lintHealth.open, 1);
  assert.equal(legacyStatus.lintHealth.awaitingReview, 1);
  assert.equal(legacyStatus.lintHealth.score, 97);
  assert.equal(legacyStatus.lintHealth.countsSource, "legacy");
  await query("UPDATE wiki_app_state SET value='[]'::jsonb WHERE key='lintFindings'");
  const empty = await lintStore.readLintStatus();
  assert.equal(empty.lintHealth.open, 0);
  assert.equal(empty.lintHealth.score, 100);
}
module.exports = { verifyFactAuditPersistence };
