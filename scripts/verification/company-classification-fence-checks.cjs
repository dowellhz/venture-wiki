"use strict";
const assert = require("node:assert/strict");
const { createPostgresCompanyEntryCommandStore } = require("../../storage/postgres/company/postgres-company-entry-command-store.js");

async function verifyCompanyClassificationFence({ query, withClient }) {
  const taxonomy = [{ level1: "软件", level2: ["企业软件"] }];
  await query("INSERT INTO wiki_app_state (key,value) VALUES ('companyTaxonomy',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify(taxonomy)]);
  const entry = { id: "classification-fence-entry", type: "公司", status: "已发布", summary: "current body" };
  await query("INSERT INTO wiki_entries (id,data) VALUES ($1,$2::jsonb)", [entry.id, JSON.stringify(entry)]);
  await query(`INSERT INTO wiki_jobs (id,job_type,payload,status,lease_id,lease_expires_at)
    VALUES ('classification-fence-job','company-directory-classification',$1::jsonb,'running','owner',clock_timestamp()+interval '1 minute')`,
  [JSON.stringify({ entryId: entry.id })]);
  let delay = false;
  let writes = 0;
  const store = createPostgresCompanyEntryCommandStore({ withClient,
    upsertEntryWithClient: async (client, next) => {
      writes++;
      await client.query("UPDATE wiki_entries SET data=$2::jsonb, revision=revision+1 WHERE id=$1", [entry.id, JSON.stringify(next)]);
      if (delay) await client.query("SELECT pg_sleep(0.4)");
    } });
  const payload = { entryId: entry.id, expectedEntry: entry, expectedTaxonomy: taxonomy, classification: { categories: ["software"] },
    executionLease: { jobId: "classification-fence-job", leaseId: "owner" } };
  const stale = await store.applyCompanyDirectoryClassification({ ...payload, expectedEntry: { ...entry, summary: "stale body" } });
  assert.equal(stale.code, "ENTRY_REVISION_CONFLICT", stale.error);
  assert.equal(writes, 0);
  const changedTree = await store.applyCompanyDirectoryClassification({ ...payload, expectedTaxonomy: [{ level1: "旧分类", level2: ["旧方向"] }] });
  assert.equal(changedTree.code, "CLASSIFICATION_TAXONOMY_CONFLICT", changedTree.error);
  assert.equal(writes, 0);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '200 milliseconds' WHERE id='classification-fence-job'");
  delay = true;
  const expired = await store.applyCompanyDirectoryClassification(payload);
  assert.equal(expired.code, "JOB_EXECUTION_LEASE_LOST", expired.error);
  assert.equal(writes, 1, "expiry must occur after the write");
  assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data, entry);
  await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()+interval '1 minute' WHERE id='classification-fence-job'");
  delay = false;
  assert.equal((await store.applyCompanyDirectoryClassification(payload)).ok, true);
  await query("DELETE FROM wiki_entries WHERE id=$1", [entry.id]);
  assert.equal((await store.applyCompanyDirectoryClassification(payload)).ok, false);
  assert.equal((await query("SELECT id FROM wiki_entries WHERE id=$1", [entry.id])).rowCount, 0);
}
module.exports = { verifyCompanyClassificationFence };
