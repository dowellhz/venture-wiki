"use strict";
const assert = require("node:assert/strict");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { createPostgresEntryWriteStore } = require("../../storage/postgres/postgres-entry-write-store.js");
const { prepareFinancingPublicationLinks } = require("../../radar-company/financing-publication-link.js");
const { suppressRadarCandidatesForDeletedEntry } = require("../../radar-company/auto-ingest-suppression.js");

async function verifyPublicationLinks({ query, withClient, options }) {
  const candidate = { id: "link-candidate", companyName: "关联公司", sourceUrl: "https://example.com/link",
    autoIngestJobId: "link-job", autoIngestTaskId: "link-task", autoIngestDraftId: "link-draft",
    autoIngestStatus: "running", autoIngestAttempts: 2 };
  const payload = { origin: "financing_radar", radarTask: { version: 1,
    candidateKey: candidate.id, taskId: candidate.autoIngestTaskId, attemptId: candidate.autoIngestJobId } };
  await query("INSERT INTO wiki_jobs (id,status,lease_id,lease_expires_at,payload) VALUES ('link-job','running','owner',clock_timestamp()+interval '5 minutes',$1)", [JSON.stringify(payload)]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data) VALUES ($1,$2)", [candidate.id, JSON.stringify(candidate)]);
  await query("INSERT INTO wiki_drafts (id,data) VALUES ('link-draft',$1)", [JSON.stringify({ id: "link-draft", content: "visible body" })]);
  await query("INSERT INTO wiki_entries (id,entry_type,title,status,data) VALUES ('link-entry','公司','关联公司','已发布',$1)",
    [JSON.stringify({ id: "link-entry", type: "公司", title: "关联公司", status: "已发布", summary: "existing" })]);
  const base = { withClient, ...options, prepareRadarPublicationLinks: prepareFinancingPublicationLinks,
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async (client, entry) => {
      await client.query("INSERT INTO wiki_entries (id,entry_type,title,data) VALUES ($1,'公司',$2,$3) ON CONFLICT (id) DO UPDATE SET data=EXCLUDED.data", [entry.id, entry.title, JSON.stringify(entry)]);
    } };
  const input = { draftId: "link-draft", entry: { id: "link-new", type: "公司", title: "关联公司", status: "已发布" },
    executionLease: { jobId: "link-job", leaseId: "owner" } };
  const failing = createPostgresEntryCommitStore({ ...base, upsertEntryWithClient: async () => { throw new Error("injected write failure"); } });
  assert.equal((await failing.commitApprovedDraftState(input)).ok, false);
  assert.equal((await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [candidate.id])).rows[0].data.entryId, undefined);
  assert.equal((await query("SELECT data FROM wiki_drafts WHERE id='link-draft'")).rows[0].data.content, "visible body");
  const store = createPostgresEntryCommitStore(base);
  const published = await store.commitApprovedDraftState(input);
  assert.equal(published.ok, true, published.error);
  assert.equal(published.mergedIntoEntryId, "link-entry");
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id='link-new'")).rowCount, 0);
  const linked = (await query("SELECT data,version FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [candidate.id])).rows[0];
  assert.equal(linked.data.entryId, "link-entry");
  assert.equal(linked.data.autoIngestEntryId, "link-entry", "publication result is durable without the reconciler");
  assert.equal(linked.data.autoIngestStatus, "succeeded");
  assert.equal(linked.data.workflow.outcome, "published");
  assert.equal(linked.data.autoIngestAttempts, 2);
  assert.equal(Number(linked.version), 1);
  const writer = createPostgresEntryWriteStore({ withClient, ...options,
    hydrateIndustryReportEntry: async entry => entry, prepareRadarDeletionSuppression: suppressRadarCandidatesForDeletedEntry });
  assert.equal((await writer.deleteEntryRecord("link-entry")).code, "RADAR_CANDIDATE_JOB_ACTIVE");
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id='link-entry'")).rowCount, 1);
  await query("UPDATE wiki_jobs SET status='completed' WHERE id='link-job'");
  const deleted = await writer.deleteEntryRecord("link-entry");
  assert.equal(deleted.ok, true, deleted.error);
  const suppressed = (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [candidate.id])).rows[0].data;
  assert.equal(suppressed.autoIngestSuppression.blocked, true);
  assert.equal(suppressed.autoIngestSuppression.entryId, "link-entry");
  assert.equal(suppressed.autoIngestAttempts, 2);
  assert.equal(suppressed.workflow.outcome, "archived");
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id='link-entry'")).rowCount, 0);

  const lateCandidate = { id: "unlinked-delete-candidate", companyName: "未关联删除公司",
    sourceUrl: "https://example.com/unlinked-delete", autoIngestJobId: "unlinked-delete-job",
    autoIngestTaskId: "unlinked-delete-task", autoIngestDraftId: "unlinked-delete-draft",
    autoIngestStatus: "running", autoIngestAttempts: 1 };
  const latePayload = { origin: "financing_radar", radarTask: { version: 1,
    candidateKey: lateCandidate.id, taskId: lateCandidate.autoIngestTaskId, attemptId: lateCandidate.autoIngestJobId } };
  await query("INSERT INTO wiki_jobs (id,status,lease_id,lease_expires_at,payload) VALUES ($1,'running','owner',clock_timestamp()+interval '5 minutes',$2)",
    [lateCandidate.autoIngestJobId, JSON.stringify(latePayload)]);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data) VALUES ($1,$2)",
    [lateCandidate.id, JSON.stringify(lateCandidate)]);
  await query("INSERT INTO wiki_drafts (id,data) VALUES ($1,$2)",
    [lateCandidate.autoIngestDraftId, JSON.stringify({ id: lateCandidate.autoIngestDraftId, content: "retained late body" })]);
  await query("INSERT INTO wiki_entries (id,entry_type,title,status,data) VALUES ($1,'公司',$2,'已发布',$3)", [
    "unlinked-delete-old", "未关联删除公司", JSON.stringify({
      id: "unlinked-delete-old", type: "公司", title: "未关联删除公司", status: "已发布",
      companyAliases: ["未关联删除"]
    })
  ]);
  const unlinkedDelete = await writer.deleteEntryRecord("unlinked-delete-old");
  assert.equal(unlinkedDelete.ok, true, unlinkedDelete.error);
  assert.equal(unlinkedDelete.radarSuppression.changed, 0, "the deletion starts before a candidate-entry link exists");
  const latePublish = await store.commitApprovedDraftState({
    draftId: lateCandidate.autoIngestDraftId,
    entry: { id: "unlinked-delete-new", type: "公司", title: "未关联删除", status: "已发布" },
    executionLease: { jobId: lateCandidate.autoIngestJobId, leaseId: "owner" }
  });
  assert.equal(latePublish.code, "RADAR_PUBLICATION_DELETED_IDENTITY");
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id='unlinked-delete-new'")).rowCount, 0);
  assert.equal((await query("SELECT data FROM wiki_drafts WHERE id=$1", [lateCandidate.autoIngestDraftId])).rows[0].data.content,
    "retained late body");
  const unchangedLateCandidate = (await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1",
    [lateCandidate.id])).rows[0].data;
  assert.equal(unchangedLateCandidate.entryId, undefined);
  assert.equal(unchangedLateCandidate.autoIngestStatus, "running");
}
module.exports = { verifyPublicationLinks };
