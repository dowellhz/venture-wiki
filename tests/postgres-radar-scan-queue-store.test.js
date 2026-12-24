"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarScanQueueStore } = require("../storage/postgres/radar/postgres-radar-scan-queue-store.js");
const job = { id: "scan", type: "financing-radar-scan", status: "queued", payload: { reason: "interval" } };
function fixture({ existing, conflict, failure } = {}) {
  const calls = [];
  const store = createPostgresRadarScanQueueStore({ mapJobRow: row => row,
    withClient: action => action({ query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("SELECT *")) return { rows: existing ? [existing] : [] };
      if (sql.includes("INSERT")) {
        if (failure) throw new Error("storage unavailable");
        return { rows: conflict ? [] : [job] };
      }
      return { rows: [] };
    } })
  });
  return { store, calls };
}
test("atomic scan enqueue locks before inspecting the empty queue and inserts without overwriting IDs", async () => {
  const f = fixture();
  const result = await f.store.enqueueRadarScanJob(job);
  assert.equal(result.ok, true);
  assert.equal(result.duplicate, false);
  assert.equal(f.calls[0].sql, "BEGIN");
  assert.match(f.calls[1].sql, /pg_advisory_xact_lock/);
  assert.match(f.calls[2].sql, /FOR UPDATE/);
  assert.match(f.calls[3].sql, /ON CONFLICT \(id\) DO NOTHING/);
  assert.equal(f.calls.at(-1).sql, "COMMIT");
});
test("active scan reuses the original job and an existing terminal identity cannot be revived", async () => {
  const existing = { id: "first-scan", status: "running" };
  const f = fixture({ existing });
  assert.deepEqual(await f.store.enqueueRadarScanJob(job), { ok: true, job: existing, duplicate: true });
  assert.equal(f.calls.some(call => call.sql.includes("INSERT")), false);
  assert.equal((await fixture({ conflict: true }).store.enqueueRadarScanJob(job)).code, "RADAR_SCAN_ID_CONFLICT");
});
test("queue errors roll back and malformed jobs do not acquire a transaction", async () => {
  const f = fixture({ failure: true });
  await assert.rejects(f.store.enqueueRadarScanJob(job), /storage unavailable/);
  assert.equal(f.calls.at(-1).sql, "ROLLBACK");
  const invalid = fixture();
  assert.equal((await invalid.store.enqueueRadarScanJob({ ...job, status: "completed" })).ok, false);
  assert.equal(invalid.calls.length, 0);
});
