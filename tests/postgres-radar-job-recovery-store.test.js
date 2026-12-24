const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarJobRecoveryStore, recordRadarJobRecoveryWithClient } = require("../storage/postgres/radar/postgres-radar-job-recovery-store.js");

test("recovery intent retains checkpoint and uses one stable key for each job/candidate pair", async () => {
  const writes = [];
  const client = { query: async (sql, params) => {
    if (sql.includes("SELECT candidate_key")) return { rows: [{ candidate_key: "candidate" }] };
    writes.push({ sql, params });
    return { rows: [] };
  } };
  const job = { id: "job", checkpoint: { draftId: "draft" } };
  for (let i = 0; i < 2; i++) await recordRadarJobRecoveryWithClient(client, job, { reason: "queue", action: "queue-stalled", now: "2026-09-28T00:00:00Z" });
  assert.equal(writes[0].params[0], writes[1].params[0]);
  assert.match(writes[0].sql, /ON CONFLICT \(task_id\) DO NOTHING/);
  assert.equal(JSON.parse(writes[0].params[3]).checkpoint.draftId, "draft");
});

test("completed recovery cannot replay or change a candidate", async () => {
  const queries = [];
  const query = async sql => {
    queries.push(sql);
    return { rows: sql.includes("SELECT status") ? [{ status: "completed" }] : [] };
  };
  const store = createPostgresRadarJobRecoveryStore({ query, withClient: fn => fn({ query }) });
  const result = await store.commitRadarJobRecovery({ recovery: { taskId: "done" } }, {});
  assert.equal(result.applied, false);
  assert.equal(queries.some(sql => sql.includes("UPDATE wiki_financing_radar_candidates")), false);
});

test("failed candidate compare-and-swap cannot acknowledge the recovery", async () => {
  const queries = [];
  const candidate = { autoIngestJobId: "job" };
  const query = async sql => {
    queries.push(sql);
    if (sql.includes("SELECT status")) return { rows: [{ status: "pending" }] };
    if (sql.includes("SELECT data, version")) return { rows: [{ data: candidate, version: 2 }] };
    return { rows: [] };
  };
  const store = createPostgresRadarJobRecoveryStore({ query, withClient: fn => fn({ query }) });
  const result = await store.commitRadarJobRecovery({ candidate, version: 1, recovery: { taskId: "recovery", candidateKey: "candidate", jobId: "job" } }, { autoIngestStatus: "retrying" });
  assert.equal(result.conflict, true);
  assert.equal(queries.some(sql => sql.includes("SET status = 'completed'")), false);
  assert.match(queries.find(sql => sql.includes("UPDATE wiki_financing_radar_candidates")), /version = \$3 AND data = \$4::jsonb/);
});
