"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarScanStore } = require("../storage/postgres/radar/postgres-radar-scan-store.js");

function fixture({ duplicateRun = false, failPatch = false, lostAt = 0, attempt = 0 } = {}) {
  const calls = [];
  const patches = [];
  let metadata;
  let fences = 0;
  const client = { query: async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes("execution_owner")) return { rows: ++fences === lostAt ? [] : [{ id: "scan" }] };
    if (sql.startsWith("SELECT job_type")) return { rows: [{ job_type: "financing-radar-scan", checkpoint: { scanExecution: { attempts: attempt } } }] };
    if (sql.startsWith("SELECT value")) return { rows: [{ value: { autoIngestSuppressions: ["retained"], setting: true } }] };
    if (sql.includes("INSERT INTO wiki_financing_radar_runs")) return { rows: duplicateRun ? [] : [{ data: JSON.parse(params[5]) }] };
    if (sql.includes("INSERT INTO wiki_financing_radar_candidates")) {
      assert.match(sql, /ON CONFLICT \(candidate_key\) DO NOTHING/);
      return { rows: params[0] === "raced-insert" ? [] : [{ data: JSON.parse(params[13]) }] };
    }
    return { rows: [] };
  } };
  const store = createPostgresRadarScanStore({
    withClient: fn => fn(client), options: { stableHash: () => "hash", dateOrNull: value => value || null },
    metaStore: {
      readMetaWithClient: async () => ({ autoIngestSuppressions: ["retained"], setting: true }),
      writeMetaWithClient: async (_tx, value) => { metadata = value; }
    },
    patchCandidate: async (tx, snapshot, patch) => {
      assert.equal(tx, client);
      patches.push({ snapshot, patch });
      if (failPatch) throw new Error("write interrupted");
      return snapshot.storageKey === "conflict" ? null : { ...snapshot, ...patch };
    }
  });
  return { store, calls, patches, metadata: () => metadata };
}

const executionLease = { jobId: "scan", leaseId: "lease" };
const run = { id: "financing_radar_run:scan", at: "2026-09-28T00:00:00Z", status: "succeeded" };

test("scan projection must match the durable claimed execution attempt", async () => {
  for (const executionAttempt of [undefined, 1, 3, "2"]) {
    const f = fixture({ attempt: 2 });
    const result = await f.store.writeFinancingRadarScan({ executionLease, run: { ...run, executionAttempt } });
    assert.equal(result.code, "RADAR_SCAN_EXECUTION_LOST");
    assert.equal(f.calls.some(call => call.sql.includes("INSERT INTO wiki_financing_radar_runs")), false);
  }
  const f = fixture({ attempt: 2 });
  assert.equal((await f.store.writeFinancingRadarScan({ executionLease, run: { ...run, executionAttempt: 2 } })).ok, true);
});

test("scan persists only changed snapshots, reports conflicts and does not delete omitted candidates", async () => {
  const f = fixture();
  const snapshot = { storageKey: "changed", companyName: "Original", autoIngestJobId: "old" };
  const same = { storageKey: "unchanged", companyName: "Same" };
  const conflict = { storageKey: "conflict", companyName: "Conflict", autoIngestJobId: "original-job" };
  const result = await f.store.writeFinancingRadarScan({ executionLease,
    expectedCandidates: [snapshot, same, conflict, { storageKey: "omitted", autoIngestStatus: "succeeded" }],
    candidates: [{ ...snapshot, sourceText: "new evidence" }, same, { ...conflict, sourceText: "stale evidence" },
      { storageKey: "new", companyName: "New" }, { storageKey: "raced-insert", companyName: "Concurrent" }],
    run, lookbackDays: 7
  });
  assert.deepEqual({ ...result }, { ok: true, runId: run.id, inserted: 1, updated: 1, unchanged: 1, conflicts: 2 });
  assert.equal(f.patches[0].snapshot, snapshot);
  assert.deepEqual(f.patches[0].patch, { sourceText: "new evidence" });
  assert.deepEqual(f.metadata(), { autoIngestSuppressions: ["retained"], setting: true, updatedAt: run.at, lookbackDays: 7 });
  assert.equal(f.calls.some(({ sql }) => /DELETE FROM wiki_financing_radar_candidates/.test(sql)), false);
  assert.equal(f.calls.at(-1).sql, "COMMIT");
});

test("a retained scan ID cannot replay candidate mutations", async () => {
  const f = fixture({ duplicateRun: true });
  const result = await f.store.writeFinancingRadarScan({ executionLease, run, candidates: [{ storageKey: "new" }] });
  assert.equal(result.replayed, true);
  assert.equal(f.patches.length, 0);
  assert.equal(f.metadata(), undefined);
  assert.equal(f.calls.some(({ sql }) => sql.includes("INSERT INTO wiki_financing_radar_candidates")), false);
});

test("scan failure rolls back the transaction and never commits metadata", async () => {
  const f = fixture({ failPatch: true });
  const candidate = { storageKey: "changed" };
  await assert.rejects(f.store.writeFinancingRadarScan({ executionLease,
    run, expectedCandidates: [candidate], candidates: [{ ...candidate, sourceText: "new" }]
  }), /write interrupted/);
  assert.equal(f.calls.at(-1).sql, "ROLLBACK");
  assert.equal(f.metadata(), undefined);
});

test("scan commits require the exact job run identity and roll back after late lease loss", async () => {
  const missing = fixture();
  assert.equal((await missing.store.writeFinancingRadarScan({ run })).code, "RADAR_SCAN_EXECUTION_LOST");
  assert.equal(missing.calls.length, 0);
  for (const lostAt of [1, 2]) {
    const f = fixture({ lostAt });
    const result = await f.store.writeFinancingRadarScan({ executionLease, run,
      candidates: [{ storageKey: "new", companyName: "New" }] });
    assert.equal(result.code, "RADAR_SCAN_EXECUTION_LOST");
    assert.equal(f.calls.at(-1).sql, "ROLLBACK");
    assert.equal(f.calls.some(call => call.sql === "COMMIT"), false);
  }
});
