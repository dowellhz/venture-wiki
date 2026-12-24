"use strict";
const assert = require("node:assert/strict");
const { createPostgresJobStore } = require("../../storage/postgres/postgres-job-store.js");
const { createEntryPublicationEffectsService } = require("../../entry/entry-publication-effects-service.js");
const { createEventBus } = require("../../shared/event-bus.js");
const { ENTRY_EVENTS } = require("../../shared/domain-events.js");
const { recordPublicationEffectsWithClient } = require("../../storage/postgres/jobs/postgres-publication-effects-store.js");

async function verifyPublicationFailures({ pool, query }) {
  const schema = (await query("SELECT current_schema() AS name")).rows[0].name;
  assert.match(schema, /^rag_recovery_check_\d+$/);
  const withClient = async run => { const client = await pool.connect(); try { return await run(client); } finally { client.release(); } };
  const store = createPostgresJobStore({ query, getPool: async () => pool, withClient, ensureSchema: async () => {} });
  const entry = { id: "publication-failure-entry", type: "公司", status: "已发布", companyIntro: "retained published content" };
  await query("INSERT INTO wiki_entries(id,data) VALUES($1,$2)", [entry.id, JSON.stringify(entry)]);
  await verifyPublicationJobIdentity(query);
  for (const mode of ["enqueue", "subscriber"]) {
    const id = `publication-failure-${mode}`;
    const payload = { version: 1, entryId: entry.id, effects: mode === "enqueue" ? [{ kind: "ceo-enrichment", personIds: [] }] : [] };
    await store.upsertJob({ id, type: "entry-publication-effects", status: "queued", payload });
    let failed = 0, independent = 0;
    const failure = { ok: false, code: "FIXTURE_IDENTITY_CONFLICT", retryable: false, error: "identity conflict" };
    const bus = createEventBus();
    bus.on(ENTRY_EVENTS.PUBLISHED, () => { failed++; return failure; }, { id: "permanent", replaySafe: true });
    bus.on(ENTRY_EVENTS.PUBLISHED, () => { independent++; }, { id: "independent", replaySafe: true });
    const service = () => createEntryPublicationEffectsService({ eventBus: bus,
      readEntry: async key => (await query("SELECT data FROM wiki_entries WHERE id=$1", [key])).rows[0]?.data,
      enqueueCeo: async () => { failed++; return [failure]; }
    });
    let firstClaim;
    let previousCheckpoint;
    for (let execution = 0; execution < 2; execution++) {
      let claim = await store.claimJob(id, { leaseId: `${id}-${execution}`, leaseDurationMs: 60000 });
      assert(claim?.leaseId);
      if (!execution) firstClaim = structuredClone(claim);
      if (execution) assert.deepEqual(claim.checkpoint, previousCheckpoint);
      const result = await service().runPublicationEffects({ job: claim, context: {
        checkpointData: claim.checkpoint,
        checkpoint: async patch => {
          const saved = await store.upsertJob({ ...claim, checkpoint: { ...claim.checkpoint, ...patch } });
          assert.notEqual(saved.conflict, true);
          claim = saved;
          return { ok: true };
        }
      } });
      assert.equal(result.status, "blocked");
      assert.equal(result.retryable, false);
      previousCheckpoint = structuredClone((await store.findJob(id)).checkpoint);
      if (!execution) {
        assert(previousCheckpoint);
        await query("UPDATE wiki_jobs SET lease_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
      }
    }
    assert.equal(failed, 1);
    assert.equal(independent, mode === "subscriber" ? 1 : 0);
    const before = (await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0];
    const stale = await store.upsertJob({ ...firstClaim, checkpoint: {} });
    assert.equal(stale.conflict, true);
    assert.deepEqual((await query("SELECT * FROM wiki_jobs WHERE id=$1", [id])).rows[0], before);
    assert.deepEqual((await query("SELECT data FROM wiki_entries WHERE id=$1", [entry.id])).rows[0].data, entry);
  }
}

async function verifyPublicationJobIdentity(query) {
  const jobId = "job_publication_identity-conflict";
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,data,version)
    VALUES($1,'wiki-lint-remediation','completed','{}','{}',7)`, [jobId]);
  await assert.rejects(() => recordPublicationEffectsWithClient({ query }, {
    draftId: "draft",
    entryId: "entry",
    relatedIdMap: {},
    stableHash: () => "identity-conflict",
    publicationEffects: { version: 1, effects: [] }
  }), error => error.code === "PUBLICATION_EFFECTS_JOB_IDENTITY_CONFLICT");
  const row = (await query("SELECT job_type,status,payload,version FROM wiki_jobs WHERE id=$1", [jobId])).rows[0];
  assert.equal(row.job_type, "wiki-lint-remediation");
  assert.equal(row.status, "completed");
  assert.deepEqual(row.payload, {});
  assert.equal(Number(row.version), 7);
}
module.exports = { verifyPublicationFailures };
