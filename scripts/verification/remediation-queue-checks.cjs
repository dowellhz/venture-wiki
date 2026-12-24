"use strict";
const assert = require("node:assert/strict");
const { remediationChainKey } = require("../../quality/wiki-lint-remediation-chain.js");
const { createPostgresRemediationQueueStore, remediationRetentionSql } = require("../../storage/postgres/quality/postgres-remediation-queue-store.js");
const { decideRemediationQueueAction, REMEDIATION_RESULT_NAMESPACE: NS } = require("../../quality/wiki-lint-remediation-queue-policy.js");

async function verifyRemediationQueue({ query, withClient }) {
  await verifyCeoTargetHistory({ query, withClient });
  const entryId = "repair-queue-entry";
  const finding = { id: "repair-queue-finding", targetType: "entry", targetId: entryId, status: "open", category: "citation_missing" };
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId,
    JSON.stringify({ id: entryId, type: "公司", status: "已发布", sourceIds: ["repair-queue-source"] })]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ('repair-queue-source',$1::jsonb)", [JSON.stringify({ id: "repair-queue-source", parsedText: "evidence" })]);
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [finding.id, JSON.stringify(finding)]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ('repair-queue-candidate',$1::jsonb,'published')",
    [JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: "repair-original" })]);
  const store = createPostgresRemediationQueueStore({ withClient, mapJobRow: row => ({ id: row.id, type: row.job_type,
    status: row.status, payload: row.payload, checkpoint: row.checkpoint, result: row.result }) });
  const enqueue = (findingId = finding.id) => store.enqueueRemediationJob({ entryId, findingId, targetField: "citations" }, { decideNext: decideRemediationQueueAction });
  const results = await Promise.all([enqueue(), enqueue(), enqueue()]);
  assert.equal(results.filter(result => result.queued).length, 1);
  assert.equal(results.filter(result => result.duplicate).length, 2);
  const root = results.find(result => result.queued).job;
  const parallelFinding = { ...finding, id: "repair-other-finding" };
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [parallelFinding.id, JSON.stringify(parallelFinding)]);
  const competing = await enqueue(parallelFinding.id);
  assert.equal(competing.reason, "entry_busy");
  assert.equal(competing.job.id, root.id);
  assert.equal((await query("SELECT key FROM wiki_app_state WHERE value->>'findingId'=$1", [parallelFinding.id])).rowCount, 0);
  const markerRow = (await query("SELECT key,value FROM wiki_app_state WHERE value->>'headJobId'=$1", [root.id])).rows[0];
  assert.equal(markerRow.value.retryLimit, 3);
  assert.equal(markerRow.value.retryDeadline, root.payload.retryDeadline);
  await query("UPDATE wiki_jobs SET status='failed',payload=jsonb_set(payload,'{retryLimit}','99'::jsonb) WHERE id=$1", [root.id]);
  assert.equal((await enqueue()).code, "REMEDIATION_HISTORY_REQUIRED");
  await query("UPDATE wiki_jobs SET payload=$2::jsonb,status='completed',result=$3::jsonb WHERE id=$1",
    [root.id, JSON.stringify(root.payload), JSON.stringify({ resultRef: "externalized" })]);
  assert.equal((await enqueue()).code, "REMEDIATION_HISTORY_REQUIRED");
  const record = { version: 1, jobId: root.id, entryId, findingId: finding.id, targetField: "citations", inputRevision: root.payload.inputRevision };
  await query(`INSERT INTO wiki_pipeline_stage_checkpoints
    (task_id,namespace,owner_type,owner_id,status,input_revision,design_version,data)
    VALUES ($1,$2,'entry',$3,'completed',$4,'1',$5::jsonb)`,
  [`${NS}:${root.id}`, NS, entryId, root.payload.inputRevision, JSON.stringify(record)]);
  assert.equal((await enqueue()).reason, "completed");
  const eligible = () => query(`SELECT id FROM wiki_jobs WHERE id=$1 AND ${remediationRetentionSql().replaceAll('$5', '$2')}`, [root.id, new Date().toISOString()]);
  assert.equal((await eligible()).rowCount, 0);
  await query("UPDATE wiki_jobs SET checkpoint=$2::jsonb WHERE id=$1", [root.id,
    JSON.stringify({ wikiLintResearch: { saved: "sources" }, wikiLintPatch: { saved: "model-result" }, other: "drop" })]);
  await query("UPDATE wiki_sources_core SET data=jsonb_set(data,'{parsedText}','\"updated evidence\"'::jsonb) WHERE id='repair-queue-source'");
  const repeated = await Promise.all([enqueue(), enqueue()]);
  assert.equal(repeated.filter(result => result.queued).length, 1);
  const child = repeated.find(result => result.queued).job;
  assert.equal(child.payload.attempt, 2);
  assert.equal(child.payload.retryDeadline, root.payload.retryDeadline);
  assert.notEqual(child.payload.inputRevision, root.payload.inputRevision);
  assert.deepEqual(child.checkpoint, { wikiLintResearch: { saved: "sources" }, wikiLintPatch: { saved: "model-result" } });
  await query("UPDATE wiki_lint_findings SET status='resolved',data=jsonb_set(data,'{status}','\"resolved\"'::jsonb) WHERE id=$1", [finding.id]);
  assert.equal((await enqueue()).reason, "finding_closed");
  await query("UPDATE wiki_lint_findings SET status='open',data=$2::jsonb WHERE id=$1", [finding.id, JSON.stringify(finding)]);
  await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [child.id]);
  const third = (await enqueue()).job;
  assert.equal(third.payload.attempt, 3);
  await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [third.id]);
  assert.equal((await enqueue()).reason, "retry_exhausted");
  await query("DELETE FROM wiki_jobs WHERE id=$1", [third.id]);
  assert.equal((await enqueue()).code, "REMEDIATION_HISTORY_REQUIRED");
  assert.equal((await query("SELECT value FROM wiki_app_state WHERE key=$1", [markerRow.key])).rows[0].value.headJobId, third.id);
  await query("UPDATE wiki_jobs SET payload=jsonb_set(payload,'{retryDeadline}','\"2000-01-01T00:00:00.000Z\"'::jsonb) WHERE id=$1", [root.id]);
  assert.equal((await eligible()).rowCount, 1);
  await query("UPDATE wiki_jobs SET payload=jsonb_set(payload,'{retryDeadline}','\"unknown\"'::jsonb) WHERE id=$1", [root.id]);
  assert.equal((await eligible()).rowCount, 0);

  // A failed permanent-marker acknowledgement rolls back both the new job and its root marker.
  const another = { ...finding, id: "repair-queue-rollback" };
  await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [another.id, JSON.stringify(another)]);
  await query(`CREATE FUNCTION reject_repair_marker() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.value->>'findingId'='repair-queue-rollback' THEN RETURN NULL; END IF; RETURN NEW; END $$`);
  await query("CREATE TRIGGER reject_repair_marker BEFORE UPDATE ON wiki_app_state FOR EACH ROW EXECUTE FUNCTION reject_repair_marker()");
  try {
    assert.equal((await enqueue(another.id)).code, "REMEDIATION_HISTORY_REQUIRED");
    assert.equal((await query("SELECT id FROM wiki_jobs WHERE payload->>'findingId'=$1", [another.id])).rowCount, 0);
    assert.equal((await query("SELECT key FROM wiki_app_state WHERE value->>'findingId'=$1", [another.id])).rowCount, 0);
  } finally {
    await query("DROP TRIGGER reject_repair_marker ON wiki_app_state");
    await query("DROP FUNCTION reject_repair_marker()");
  }
  // Legacy job records without the permanent root must never be treated as unused budget.
  await query("INSERT INTO wiki_jobs (id,job_type,status,payload) VALUES ('repair-legacy-job','wiki-lint-remediation','failed',$1::jsonb)",
    [JSON.stringify({ entryId, findingId: another.id, targetField: "citations" })]);
  assert.equal((await enqueue(another.id)).code, "REMEDIATION_HISTORY_REQUIRED");
  await query("DELETE FROM wiki_jobs WHERE id='repair-legacy-job'");
  await query("INSERT INTO wiki_lint_executions (id,data) VALUES ('repair-legacy-execution',$1::jsonb)",
    [JSON.stringify({ findingId: another.id, mode: "auto_remediation", stage: "generated", targetField: "citations" })]);
  assert.equal((await enqueue(another.id)).code, "REMEDIATION_HISTORY_REQUIRED");
  const raceEntry = "repair-admission-race";
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [raceEntry,
    JSON.stringify({ id: raceEntry, type: "公司", status: "已发布", sourceIds: ["repair-queue-source"] })]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
    [raceEntry, JSON.stringify({ autoIngestEntryId: raceEntry, autoIngestTaskId: "race-original" })]);
  for (const id of ["repair-race-a", "repair-race-b"]) await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)",
    [id, JSON.stringify({ ...finding, id, targetId: raceEntry })]);
  const admitted = await Promise.all(["repair-race-a", "repair-race-b"].map(findingId => store.enqueueRemediationJob(
    { entryId: raceEntry, findingId, targetField: "citations" }, { decideNext: decideRemediationQueueAction })));
  assert.equal(admitted.filter(result => result.queued).length, 1);
  assert.equal(admitted.filter(result => result.reason === "entry_busy").length, 1);
  assert.equal((await query("SELECT id FROM wiki_jobs WHERE payload->>'entryId'=$1", [raceEntry])).rowCount, 1);
}
module.exports = { verifyRemediationQueue };

async function verifyCeoTargetHistory({ query, withClient }) {
  const entryId = "ceo-target-entry";
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entryId, JSON.stringify({ id: entryId, type: "公司", status: "已发布", sourceIds: ["ceo-target-source"] })]);
  await query("INSERT INTO wiki_sources_core (id,data) VALUES ('ceo-target-source','{\"id\":\"ceo-target-source\",\"parsedText\":\"CEO evidence\"}'::jsonb)");
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data,workflow_outcome) VALUES ($1,$2::jsonb,'published')",
    [entryId, JSON.stringify({ autoIngestEntryId: entryId, autoIngestTaskId: "ceo-original" })]);
  const store = createPostgresRemediationQueueStore({ withClient, mapJobRow: row => ({ id: row.id, type: row.job_type, status: row.status, payload: row.payload }) });
  for (const kind of ["none", "marker", "job", "execution"]) {
    const findingId = `ceo-target-${kind}`;
    const finding = { id: findingId, targetType: "entry", targetId: entryId, category: "thin_ceo_profile", status: "open" };
    await query("INSERT INTO wiki_lint_findings (id,status,data) VALUES ($1,'open',$2::jsonb)", [findingId, JSON.stringify(finding)]);
    const payload = { entryId, findingId, targetField: "sections.创始团队" };
    if (kind === "marker") await query("INSERT INTO wiki_app_state (key,value) VALUES ($1,$2::jsonb)",
      [remediationChainKey(payload), JSON.stringify({ ...payload, rootJobId: "retired-old-job", attempt: 3 })]);
    if (kind === "job") await query("INSERT INTO wiki_jobs (id,job_type,status,payload) VALUES ($1,'wiki-lint-remediation','failed',$2::jsonb)", [findingId, JSON.stringify(payload)]);
    if (kind === "execution") await query("INSERT INTO wiki_lint_executions (id,data) VALUES ($1,$2::jsonb)", [findingId, JSON.stringify({ ...payload, mode: "auto_remediation", stage: "applied" })]);
    const result = await store.enqueueRemediationJob({ entryId, findingId, targetField: "sections.CEO" }, { decideNext: decideRemediationQueueAction });
    if (kind === "none") {
      assert.equal(result.job.payload.targetField, "sections.CEO");
      assert.equal(result.job.payload.businessTaskId, "ceo-original");
      await query("UPDATE wiki_jobs SET status='failed' WHERE id=$1", [result.job.id]);
    } else {
      assert.equal(result.code, "REMEDIATION_HISTORY_REQUIRED");
      assert.equal((await query("SELECT id FROM wiki_jobs WHERE payload->>'findingId'=$1 AND payload->>'targetField'='sections.CEO'", [findingId])).rowCount, 0);
      assert.equal((await query("SELECT key FROM wiki_app_state WHERE key=$1", [remediationChainKey({ entryId, findingId, targetField: "sections.CEO" })])).rowCount, 0);
    }
  }
}
