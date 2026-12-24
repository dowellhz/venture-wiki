"use strict";
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../../shared/derived-artifact-model.js");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { prepareFinancingPublicationLinks } = require("../../radar-company/financing-publication-link.js");
const { readRadarDraftApprovalBinding } = require("../../storage/postgres/radar/postgres-radar-draft-approval-guard.js");

async function verifyDraftApprovalLease({ query, withClient, options }) {
  const draft = { id: "review-draft", title: "复审租约公司", type: "公司", companyIntro: "保留正文" };
  const candidate = { id: "review-candidate", companyName: draft.title, autoIngestTaskId: "review-task",
    autoIngestDraftId: draft.id, autoIngestStatus: "failed", autoIngestAttempts: 2 };
  const execution = { candidateKey: candidate.id, taskId: candidate.autoIngestTaskId, leaseId: "review-owner", version: 1,
    draftRevision: createHash("sha256").update(stableSerialize(draft)).digest("hex") };
  await query("INSERT INTO wiki_drafts (id,data) VALUES ($1,$2)", [draft.id, JSON.stringify(draft)]);
  await query(`INSERT INTO wiki_financing_radar_candidates
    (candidate_key,data,version,workflow_outcome,lease_id,lease_expires_at,work_checkpoint)
    VALUES ($1,$2,1,'failed','review-owner',clock_timestamp()+interval '5 minutes','{"purpose":"review_retained_draft"}')`,
  [candidate.id, JSON.stringify(candidate)]);
  const binding = await withClient(client => readRadarDraftApprovalBinding(client, draft.id));
  assert.equal(binding.candidate.storageKey, candidate.id);
  assert.equal(binding.draftRevision, execution.draftRevision);
  await query("INSERT INTO wiki_financing_radar_candidates (candidate_key,data) VALUES ('ambiguous-review',$1)", [JSON.stringify(candidate)]);
  assert.equal((await withClient(client => readRadarDraftApprovalBinding(client, draft.id))).code, "RADAR_DRAFT_APPROVAL_CONFLICT");
  await query("DELETE FROM wiki_financing_radar_candidates WHERE candidate_key='ambiguous-review'");
  let delay = false;
  let entryWrites = 0;
  const store = createPostgresEntryCommitStore({ withClient, ...options,
    prepareRadarPublicationLinks: prepareFinancingPublicationLinks,
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: async (client, entry) => {
      await client.query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2)", [entry.id, JSON.stringify(entry)]);
      entryWrites += 1;
      if (delay) await client.query("SELECT pg_sleep(0.4)");
    }
  });
  const request = { draftId: draft.id, entry: { id: "review-entry", title: draft.title, type: "公司" }, candidateExecution: execution };
  const wrong = await store.commitApprovedDraftState({ ...request, candidateExecution: { ...execution, draftRevision: "0".repeat(64) } });
  assert.equal(wrong.code, "RADAR_DRAFT_APPROVAL_CONFLICT");
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id=$1", [draft.id])).rowCount, 1);
  delay = true;
  await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()+interval '200 milliseconds' WHERE candidate_key=$1", [candidate.id]);
  const expired = await store.commitApprovedDraftState(request);
  assert.equal(entryWrites, 1, "expiry must be observed after publication writes, not before work starts");
  assert.equal(expired.code, "RADAR_CANDIDATE_LEASE_LOST", expired.error);
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id='review-entry'")).rowCount, 0);
  assert.equal((await query("SELECT data FROM wiki_drafts WHERE id=$1", [draft.id])).rows[0].data.companyIntro, "保留正文");
  assert.equal((await query("SELECT data FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [candidate.id])).rows[0].data.autoIngestDraftId, draft.id);
  delay = false;
  await query("UPDATE wiki_financing_radar_candidates SET lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE candidate_key=$1", [candidate.id]);
  const success = await store.commitApprovedDraftState(request);
  assert.equal(success.ok, true, success.error);
  const published = (await query("SELECT data,lease_id FROM wiki_financing_radar_candidates WHERE candidate_key=$1", [candidate.id])).rows[0];
  assert.equal(published.data.autoIngestEntryId, "review-entry");
  assert.equal(published.lease_id, "");
  assert.equal((await query("SELECT id FROM wiki_drafts WHERE id=$1", [draft.id])).rowCount, 0);
}

module.exports = { verifyDraftApprovalLease };
