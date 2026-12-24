"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresManualEvidenceRetentionStore } = require("../storage/postgres/radar/postgres-manual-evidence-retention-store.js");
const digest = "a".repeat(64), ref = `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`;
const patch = { sourceTextRef: ref, sourceTextSnapshot: { version: 1, ref, digest, byteSize: 12 },
  sourceTextTruncated: false, manualEvidenceEvaluationStatus: "pending", manualEvidenceUrls: [] };
const work = { candidateKey: "candidate", leaseId: "expired-lease", version: 3 };
function fixture({ count = 0, failInsert = false } = {}) {
  const calls = []; let saved;
  const store = createPostgresManualEvidenceRetentionStore({ withClient: fn => fn({ query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith("SELECT owner_id")) return { rows: saved ? [saved] : [] };
    if (sql.startsWith("SELECT count")) return { rows: [{ count }] };
    if (sql.startsWith("INSERT")) {
      if (failInsert) throw new Error("disk unavailable");
      saved = { owner_id: params[2], data: JSON.parse(params[3]) };
    }
    return { rows: [] };
  } }) });
  return { store, calls, saved: () => saved };
}
test("expired execution retains immutable source independently and replay preserves its first receipt", async () => {
  const f = fixture();
  const first = await f.store.retainManualEvidenceSource(work, patch, "lost ownership");
  assert.equal(first.ok, true); assert.equal(first.replayed, false);
  const again = await f.store.retainManualEvidenceSource({ ...work, leaseId: "another", version: 4 }, patch, "another reason");
  assert.equal(again.replayed, true); assert.deepEqual(again.receipt, first.receipt);
  assert.deepEqual(first.receipt.execution, { leaseId: work.leaseId, version: 3 });
  assert.equal(f.calls.filter(call => call.sql.startsWith("INSERT")).length, 1);
  assert.ok(f.calls.find(call => call.sql.includes("pg_advisory_xact_lock")));
  for (const call of f.calls) assert.doesNotMatch(call.sql, /wiki_financing_radar_candidates|UPDATE|DELETE/);
});
test("invalid identity and mutable or invalid source references never reach storage", async () => {
  const f = fixture();
  for (const identity of [{}, { ...work, candidateKey: {} }, { ...work, version: 0 }]) {
    assert.equal((await f.store.retainManualEvidenceSource(identity, patch)).ok, false);
  }
  assert.equal((await f.store.retainManualEvidenceSource(work, { ...patch, sourceTextTruncated: true })).ok, false);
  assert.equal(f.calls.length, 0);
});
test("cap refuses new retention without changing data; descriptor conflict never replaces receipt", async () => {
  const capped = fixture({ count: 64 });
  assert.equal((await capped.store.retainManualEvidenceSource(work, patch)).code, "RADAR_SOURCE_RETENTION_FULL");
  assert.equal(capped.saved(), undefined);
  const f = fixture(); await f.store.retainManualEvidenceSource(work, patch);
  const conflict = await f.store.retainManualEvidenceSource(work, { ...patch, sourceTextSnapshot: { ...patch.sourceTextSnapshot, byteSize: 13 } });
  assert.equal(conflict.code, "RADAR_SOURCE_RETENTION_CONFLICT");
  assert.equal(f.saved().data.sourceSnapshot.byteSize, 12);
});
test("failed journal write rolls back and does not issue a receipt", async () => {
  const f = fixture({ failInsert: true });
  await assert.rejects(f.store.retainManualEvidenceSource(work, patch), /disk unavailable/);
  assert.equal(f.calls.at(-1).sql, "ROLLBACK"); assert.equal(f.saved(), undefined);
});
test("retention listing is bounded and independent of candidate existence; reader scopes namespace and checks identity", async () => {
  const id = `radar-evidence-source-v1:${"c".repeat(64)}`, nextId = `radar-evidence-source-v1:${"d".repeat(64)}`;
  const receipt = { id, candidateKey: "deleted-key", sourceSnapshot: patch.sourceTextSnapshot };
  let calls = 0, corrupt = false;
  const store = createPostgresManualEvidenceRetentionStore({ withClient: fn => fn({ query: async (sql, params) => {
    calls++; assert.match(sql, /^SELECT/); assert.doesNotMatch(sql, /wiki_financing_radar_candidates|INSERT|UPDATE|DELETE/);
    assert.equal(params[0], "radar-evidence-source-v1");
    const row = { task_id: id, owner_id: corrupt ? "wrong" : receipt.candidateKey, data: receipt };
    if (sql.includes("ORDER BY")) {
      assert.deepEqual(params, ["radar-evidence-source-v1", "deleted-key", "", 2]);
      return { rows: [row, { task_id: nextId, owner_id: "deleted-key", data: { ...receipt, id: nextId } }] };
    }
    assert.equal(params[1], id); return { rows: [row] };
  } }) });
  const page = await store.listManualEvidenceRetainedSources({ candidateKey: "deleted-key", limit: 1 });
  assert.deepEqual(page.receipts, [receipt]); assert.equal(page.nextCursor, id);
  assert.deepEqual((await store.readManualEvidenceRetainedSource(id)).receipt, receipt);
  corrupt = true;
  assert.equal((await store.readManualEvidenceRetainedSource(id)).code, "RADAR_SOURCE_RETENTION_CONFLICT");
  assert.equal((await store.listManualEvidenceRetainedSources({ candidateKey: "deleted-key", limit: 1 })).ok, false);
  assert.equal(calls, 4);
});
test("invalid retained-source selectors fail before IO", async () => {
  const store = createPostgresManualEvidenceRetentionStore({ withClient: () => assert.fail("invalid query reached IO") });
  for (const value of [null, "", "radar-model-budget-v1:abc", "radar-evidence-source-v1:' OR TRUE"]) {
    assert.equal((await store.readManualEvidenceRetainedSource(value)).code, "RADAR_SOURCE_RETENTION_QUERY_INVALID");
  }
  for (const input of [{ candidateKey: {} }, { limit: 0 }, { limit: 101 }, { limit: 1.5 }, { afterId: "invalid" }]) {
    assert.equal((await store.listManualEvidenceRetainedSources(input)).code, "RADAR_SOURCE_RETENTION_QUERY_INVALID");
  }
});
