"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarScanClaimStore } = require("../storage/postgres/radar/postgres-radar-scan-claim-store.js");
function fixture(row) {
  const calls = [];
  const store = createPostgresRadarScanClaimStore({ mapJobRow: value => value,
    withClient: action => action({ query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT *")) return { rows: row ? [row] : [] };
      if (sql.includes("SELECT clock_timestamp")) return { rows: [{ at: "2026-09-28T00:00:00Z" }] };
      if (sql.includes("UPDATE wiki_jobs")) return { rows: [{ ...row, status: params[1], checkpoint: JSON.parse(params[2]) }] };
      return { rows: [] };
    } }) });
  return { store, calls };
}
test("scan claim locks runnable scans and persists the domain decision with existing artifacts", async () => {
  for (const allowed of [true, false]) {
    const f = fixture({ id: "scan", checkpoint: { radarScanArtifacts: { original: {} } } });
    const result = await f.store.claimRadarScanJob({ leaseId: "new", leaseDurationMs: 1000,
      decideExecution: (_job, at) => { assert.equal(at, "2026-09-28T00:00:00.000Z"); return {
        ok: true, allowed, execution: { attempts: 3 }, error: allowed ? "" : "exhausted"
      }; } });
    assert.equal(result.claimed, allowed);
    assert.equal(result.job.status, allowed ? "running" : "failed");
    assert.deepEqual(result.job.checkpoint.radarScanArtifacts, { original: {} });
    assert.match(f.calls[1].sql, /FOR UPDATE SKIP LOCKED/);
    assert.match(f.calls[1].sql, /lease_expires_at <= clock_timestamp\(\)/);
    assert.match(f.calls[1].sql, /jsonb_typeof\(checkpoint->'scanRetry'\)/);
    assert.match(f.calls[1].sql, /CASE WHEN[\s\S]+::timestamptz/);
    assert.equal(f.calls.at(-1).sql, "COMMIT");
  }
});
test("empty queues never invoke a decision or update", async () => {
  const f = fixture();
  assert.equal((await f.store.claimRadarScanJob({ leaseId: "new", leaseDurationMs: 1000,
    decideExecution: () => assert.fail("empty queue") })).claimed, false);
  assert.equal(f.calls.some(call => call.sql.includes("UPDATE wiki_jobs")), false);
});
