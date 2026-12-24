"use strict";

const assert = require("node:assert/strict");
const {
  createPostgresPersonMaintenanceStore
} = require("../../storage/postgres/person/postgres-person-maintenance-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { stableHash, dateOrNull } = require("../../storage/postgres/postgres-wiki-utils.js");

async function verifyPersonMaintenanceCommit({ pool, query }) {
  const withClient = async action => {
    const client = await pool.connect();
    try { return await action(client); }
    finally { client.release(); }
  };
  const store = createPostgresPersonMaintenanceStore({
    query,
    withClient,
    prepareEntryForStorage: async entry => {
      const { entryRevision: _revision, ...persistable } = entry;
      return { entry: persistable, industryReport: null };
    },
    upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, { stableHash, dateOrNull }),
    upsertIndustryReportWithClient: async () => {}
  });
  const existingId = "person-maintenance-existing";
  const newId = "person-maintenance-new";
  const jobId = "job_person_enrich_maintenance";
  await query(`INSERT INTO wiki_entries(id,title,entry_type,status,data)
      VALUES($1,'Existing','人物','已发布',$2::jsonb)`, [existingId,
      JSON.stringify({ id: existingId, title: "Existing", type: "人物", status: "已发布" })]);
    await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,result,data,version)
      VALUES($1,'person-ceo-enrichment','completed',$2::jsonb,$3::jsonb,$4::jsonb,3)`, [jobId,
      JSON.stringify({ source: "bulk-ceo-enrichment" }), JSON.stringify({ facts: 1 }),
      JSON.stringify({ id: jobId, type: "person-ceo-enrichment", status: "completed",
        payload: { source: "bulk-ceo-enrichment" }, result: { facts: 1 }, version: 3 })]);

    const snapshot = await store.readPersonMaintenanceState({ includeJobs: true });
    const existing = snapshot.entries.find(entry => entry.id === existingId);
    const job = snapshot.jobs.find(item => item.id === jobId);
    assert(existing);
    assert(job);
    const committed = await store.commitPersonMaintenanceBatch({
      entries: [
        { entry: { ...existing, summary: "committed" }, expectedRevision: existing.entryRevision },
        { entry: { id: newId, title: "New", type: "人物", status: "草稿", summary: "created" }, expectedRevision: null }
      ],
      jobs: [{
        job: { ...job, result: { ...job.result, lowCoverage: true, coverageStatus: "low_coverage" } },
        expectedVersion: job.version,
        expectedFacts: 1
      }]
    });
    assert.equal(committed.ok, true, committed.error);
    assert.equal((await query("SELECT data->>'summary' AS summary FROM wiki_entries WHERE id=$1", [existingId])).rows[0].summary, "committed");
    assert.equal((await query("SELECT data->>'summary' AS summary FROM wiki_entries WHERE id=$1", [newId])).rows[0].summary, "created");
    assert.equal((await query("SELECT version,result->>'coverageStatus' AS coverage FROM wiki_jobs WHERE id=$1", [jobId])).rows[0].coverage, "low_coverage");

    const staleSnapshot = await store.readPersonMaintenanceState({ includeJobs: true });
    const staleExisting = staleSnapshot.entries.find(entry => entry.id === existingId);
    const staleJob = staleSnapshot.jobs.find(item => item.id === jobId);
    await query("UPDATE wiki_jobs SET version=version+1 WHERE id=$1", [jobId]);
    const rejected = await store.commitPersonMaintenanceBatch({
      entries: [{ entry: { ...staleExisting, summary: "must roll back" }, expectedRevision: staleExisting.entryRevision }],
      jobs: [{ job: staleJob, expectedVersion: staleJob.version, expectedFacts: Number(staleJob.result?.facts || 0) }]
    });
    assert.equal(rejected.code, "PERSON_MAINTENANCE_JOB_CONFLICT");
    assert.equal((await query("SELECT data->>'summary' AS summary FROM wiki_entries WHERE id=$1", [existingId])).rows[0].summary, "committed");

    const newConflict = await store.commitPersonMaintenanceBatch({
      entries: [{ entry: { id: newId, title: "Duplicate", type: "人物" }, expectedRevision: null }]
    });
  assert.equal(newConflict.code, "PERSON_MAINTENANCE_ENTRY_CONFLICT");
}

module.exports = { verifyPersonMaintenanceCommit };
