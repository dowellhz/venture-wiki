"use strict";
const assert = require("node:assert/strict");
const { createPostgresEntryCommitStore } = require("../../storage/postgres/postgres-entry-commit-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
async function verifyPublicationReceipts({ query, withClient, options }) {
  const createStore = () => createPostgresEntryCommitStore({ withClient, ...options, prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, options) });
  const input = { draftId: "receipt-draft", entry: { id: "receipt-entry", type: "资料", title: "回执验收", companyIntro: "原发布正文", status: "已发布" },
    publicationEffects: { version: 1, event: { actor: "fixture" }, effects: [] } };
  const [first, second] = await Promise.all([createStore().commitApprovedDraftState(input), createStore().commitApprovedDraftState(input)]);
  assert.equal(first.ok, true, first.error); assert.equal(second.ok, true, second.error);
  assert.equal([first, second].filter(item => item.duplicate).length, 1);
  assert.equal(first.publicationVersion.id, second.publicationVersion.id);
  const versions = () => query("SELECT * FROM wiki_entry_versions WHERE entry_id='receipt-entry'");
  assert.equal((await versions()).rowCount, 1);
  await query("UPDATE wiki_entries SET data=jsonb_set(data,'{companyIntro}','\"后续人工编辑\"') WHERE id='receipt-entry'");
  await query("DELETE FROM wiki_jobs WHERE id=$1", [first.publicationJobId]);
  const replay = await createStore().commitApprovedDraftState(input);
  assert.equal(replay.duplicate, true);
  assert.equal((await query("SELECT data FROM wiki_entries WHERE id='receipt-entry'")).rows[0].data.companyIntro, "后续人工编辑");
  assert.equal((await versions()).rowCount, 1);
  const changed = await createStore().commitApprovedDraftState({ ...input, entry: { ...input.entry, companyIntro: "不同输入" } });
  assert.equal(changed.code, "PUBLICATION_INPUT_CHANGED");
  await query("DELETE FROM wiki_entries WHERE id='receipt-entry'");
  assert.equal((await createStore().commitApprovedDraftState(input)).code, "PUBLICATION_ENTRY_DELETED");
  assert.equal((await query("SELECT * FROM wiki_entry_publication_receipts WHERE draft_id='receipt-draft'")).rowCount, 1);
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id='receipt-entry'")).rowCount, 0);
  await query("INSERT INTO wiki_jobs(id,status,lease_id,lease_expires_at) VALUES ('receipt-owner','running','owner',clock_timestamp()+interval '200 milliseconds')");
  await query(`CREATE FUNCTION delay_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.draft_id='lease-receipt' THEN PERFORM pg_sleep(0.4); END IF; RETURN NEW; END $$`);
  await query("CREATE TRIGGER delay_receipt AFTER INSERT ON wiki_entry_publication_receipts FOR EACH ROW EXECUTE FUNCTION delay_receipt()");
  const expired = await createStore().commitApprovedDraftState({ ...input, draftId: "lease-receipt", entry: { ...input.entry, id: "lease-receipt-entry" },
    executionLease: { jobId: "receipt-owner", leaseId: "owner" } });
  assert.equal(expired.code, "JOB_EXECUTION_LEASE_LOST", expired.error);
  assert.equal((await query("SELECT * FROM wiki_entry_publication_receipts WHERE draft_id='lease-receipt'")).rowCount, 0);
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id='lease-receipt-entry'")).rowCount, 0);
  assert.equal((await query("SELECT id FROM wiki_entry_versions WHERE entry_id='lease-receipt-entry'")).rowCount, 0);
  await query("DROP TRIGGER delay_receipt ON wiki_entry_publication_receipts");
  await query(`INSERT INTO wiki_jobs(id,job_type,payload) VALUES ('historical-publish','entry-publication-effects',
    '{"event":{"draftId":"old-receipt-draft"}}')`);
  assert.equal((await createStore().commitApprovedDraftState({ ...input, draftId: "old-receipt-draft" })).code, "PUBLICATION_RECEIPT_MIGRATION_REQUIRED");
}
module.exports = { verifyPublicationReceipts };
