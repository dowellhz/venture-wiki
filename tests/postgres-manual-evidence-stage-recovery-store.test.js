"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createManualEvidenceSourceIntent } = require("../radar-company/manual-evidence-source-intent.js");
const { createPostgresManualEvidenceStageRecoveryStore } = require("../storage/postgres/radar/postgres-manual-evidence-stage-recovery-store.js");
test("stage recovery locks before mutation and leaves missing candidate absent", async () => {
  const digest = "a".repeat(64), snapshot = { version: 1, ref: `financing-radar-sources/${"b".repeat(24)}-${digest}.txt`, digest, byteSize: 4 };
  const progress = { version: 1, inputRevision: digest, requestKey: digest, urls: [], completed: [], failures: [], fetchBudget: { version: 1, attempts: [] } };
  const intent = createManualEvidenceSourceIntent({ candidateKey: "deleted", leaseId: "old", version: 3 }, snapshot, progress).intent;
  const calls = [];
  const store = createPostgresManualEvidenceStageRecoveryStore({ withClient: fn => fn({ query: async (sql, values) => {
    calls.push(sql); if (sql.startsWith("SELECT")) { assert.match(sql, /FOR UPDATE/); assert.deepEqual(values, ["deleted"]); }
    return { rows: [] };
  } }) });
  assert.equal((await store.restoreManualEvidenceSourceProgress(intent)).disposition, "obsolete");
  assert.deepEqual(calls.map(sql => sql.split(" ")[0]), ["BEGIN", "SELECT", "COMMIT"]);
});
