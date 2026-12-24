"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarMutationStore } = require("../storage/postgres/radar/postgres-radar-mutation-store.js");

function fixture({ meta = {}, jobs = [], conflictKey = "" } = {}) {
  const queries = [], patches = [], writes = [];
  const client = { query: async (sql, params) => {
    queries.push({ sql, params });
    if (sql.startsWith("SELECT value")) return { rows: [{ value: meta }] };
    if (sql.startsWith("SELECT id, status")) return { rows: jobs };
    return { rows: [] };
  } };
  const store = createPostgresRadarMutationStore({
    withClient: fn => fn(client), options: { stableHash: () => "fallback" },
    metaStore: {
      readMetaWithClient: async () => structuredClone(meta),
      writeMetaWithClient: async (_tx, value) => writes.push(value)
    },
    patchCandidate: async (tx, candidate, patch, removed) => {
      assert.equal(tx, client); patches.push({ candidate, patch, removed });
      return candidate.storageKey === conflictKey ? null : { ...candidate, ...patch };
    }
  });
  return { store, queries, patches, writes };
}

test("automatic recovery requires an existing terminal binding within the mutation transaction", async () => {
  for (const jobs of [[], [{ id: "old", status: "unknown" }], [{ id: "old", status: "running" }], [{ id: "old", status: "failed" }]]) {
    const f = fixture({ jobs });
    const candidate = { storageKey: "candidate", autoIngestJobId: "old" };
    const result = await f.store.commitFinancingRadarMutation({
      expectedRadar: { candidates: [candidate] }, nextRadar: { candidates: [{ ...candidate, autoIngestJobId: "" }] },
      requireTerminalBinding: true
    });
    assert.equal(result.ok, jobs[0]?.status === "failed");
    assert.equal(f.patches.length, result.ok ? 1 : 0);
    assert.equal(f.queries.at(-1).sql, result.ok ? "COMMIT" : "ROLLBACK");
  }
  const f = fixture();
  const result = await f.store.commitFinancingRadarMutation({
    expectedRadar: { candidates: [{ storageKey: "candidate" }] },
    nextRadar: { candidates: [{ storageKey: "candidate", autoIngestStatus: "retrying" }] }, requireTerminalBinding: true
  });
  assert.equal(result.code, "RADAR_CANDIDATE_JOB_UNCONFIRMED");
  assert.equal(f.patches.length, 0);
});

test("admin mutation uses original snapshots and removes suppression fields atomically with metadata", async () => {
  const candidate = { storageKey: "candidate", autoIngestJobId: "terminal", autoIngestSuppression: { blocked: true } };
  const f = fixture({ meta: { autoIngestSuppressions: { candidate: true }, unrelated: "newer" } });
  const result = await f.store.commitFinancingRadarMutation({
    expectedRadar: { candidates: [candidate], autoIngestSuppressions: { candidate: true }, unrelated: "old" },
    nextRadar: { candidates: [{ storageKey: "candidate", autoIngestJobId: "" }], autoIngestSuppressions: {}, unrelated: "old" }
  });
  assert.equal(result.ok, true);
  assert.equal(f.patches[0].candidate, candidate);
  assert.deepEqual(f.patches[0].removed, ["autoIngestSuppression"]);
  assert.equal(f.patches[0].patch.autoIngestSuppression, null);
  assert.deepEqual(f.writes[0].autoIngestSuppressions, {});
  assert.equal(f.writes[0].unrelated, "newer");
  assert.equal(f.queries.at(-1).sql, "COMMIT");
});

test("a later candidate conflict rolls back earlier patches and prevents metadata commit", async () => {
  const f = fixture({ conflictKey: "b" });
  const candidates = [{ storageKey: "a" }, { storageKey: "b" }];
  const result = await f.store.commitFinancingRadarMutation({ expectedRadar: { candidates },
    nextRadar: { candidates: candidates.map(c => ({ ...c, sourceText: "change" })) } });
  assert.equal(result.code, "RADAR_CANDIDATE_WRITE_CONFLICT");
  assert.equal(f.patches.length, 2);
  assert.equal(f.writes.length, 0);
  assert.equal(f.queries.at(-1).sql, "ROLLBACK");
});

test("active task bindings block admin mutation before candidate writes", async () => {
  const f = fixture({ jobs: [{ id: "live", status: "running" }] });
  const candidate = { storageKey: "a", autoIngestJobId: "live" };
  const result = await f.store.commitFinancingRadarMutation({ expectedRadar: { candidates: [candidate] },
    nextRadar: { candidates: [{ ...candidate, autoIngestJobId: "" }] } });
  assert.equal(result.code, "RADAR_CANDIDATE_JOB_ACTIVE");
  assert.equal(f.patches.length, 0);
  assert.equal(f.queries.at(-1).sql, "ROLLBACK");
});

test("metadata conflicts and record deletion are rejected without fallback", async () => {
  const f = fixture({ meta: { autoIngestSuppressions: { newer: true } } });
  const conflict = await f.store.commitFinancingRadarMutation({ expectedRadar: { candidates: [], autoIngestSuppressions: { old: true } },
    nextRadar: { candidates: [], autoIngestSuppressions: {} } });
  assert.equal(conflict.code, "RADAR_CANDIDATE_WRITE_CONFLICT");
  const deletion = await f.store.commitFinancingRadarMutation({ expectedRadar: { candidates: [{ storageKey: "a" }] }, nextRadar: { candidates: [] } });
  assert.equal(deletion.code, "RADAR_MUTATION_RECORD_SET_CHANGED");
  assert.equal(f.patches.length, 0);
});


test("historical grants check reverse active job identity even with a missing candidate binding", async () => {
  for (const status of ["queued", "running"]) {
    const f = fixture({ jobs: [{ id: "orphan", status }] });
    const candidate = { storageKey: "candidate", autoIngestStatus: "failed", autoIngestAttempts: 2 };
    const result = await f.store.commitFinancingRadarMutation({ expectedRadar: { candidates: [candidate] },
      nextRadar: { candidates: [{ ...candidate, autoIngestTaskId: "business", autoIngestHistoricalGrant: { version: 1 } }] } });
    assert.equal(result.code, "RADAR_CANDIDATE_JOB_ACTIVE");
    assert.equal(f.patches.length, 0);
    const lookup = f.queries.find(item => item.sql.startsWith("SELECT id, status"));
    assert.deepEqual(lookup.params, [[], ["business"], ["candidate"]]);
    assert.equal(f.queries.at(-1).sql, "ROLLBACK");
  }
});
