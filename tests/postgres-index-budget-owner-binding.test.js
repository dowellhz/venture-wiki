"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { bindIndexBudgetOwnerWithClient } = require("../storage/postgres/indexing/postgres-index-budget-owner-binding.js");
const { assertGenericCheckpointAccess } = require("../shared/pipeline-checkpoint-contract.js");
function fixture() {
  const rows = new Map(); let inserts = 0;
  return { rows, inserts: () => inserts, client: { query: async (sql, params) => {
    if (sql.startsWith("SELECT")) return { rows: rows.has(params[0]) ? [rows.get(params[0])] : [] };
    assert.match(sql, /ON CONFLICT\(task_id\) DO NOTHING/);
    if (rows.has(params[0])) return { rows: [] };
    inserts++;
    const row = { namespace: params[1], owner_type: params[2], owner_id: params[3], data: JSON.parse(params[4]) };
    rows.set(params[0], row);
    return { rows: [row] };
  } } };
}
const ordinary = { targetKind: "source", targetId: "source", ownerKind: "standalone", taskId: "ordinary-task" };
test("owner binding persists across replacement jobs without another insert", async () => {
  const f = fixture();
  assert.equal((await bindIndexBudgetOwnerWithClient(f.client, ordinary, "ledger", { allowCreate: true })).ok, true);
  assert.equal((await bindIndexBudgetOwnerWithClient(f.client, { ...ordinary, jobId: "new" }, "ledger")).ok, true);
  assert.equal(f.inserts(), 1);
});
for (const radarFirst of [false, true]) test(`index budget cannot switch owner after ${radarFirst ? "radar" : "standalone"} admission`, async () => {
  const f = fixture();
  const radar = { ...ordinary, ownerKind: "radar", candidateKey: "candidate", taskId: "radar-task" };
  await bindIndexBudgetOwnerWithClient(f.client, radarFirst ? radar : ordinary, "first", { allowCreate: true });
  const before = structuredClone([...f.rows]);
  const result = await bindIndexBudgetOwnerWithClient(f.client, radarFirst ? ordinary : radar, "other", { allowCreate: true });
  assert.equal(result.code, "INDEX_MODEL_BUDGET_OWNER_CHANGED");
  assert.deepEqual([...f.rows], before);
  assert.equal(f.inserts(), 1);
});
test("artifact or budget writes cannot recreate missing ownership records", async () => {
  const f = fixture();
  assert.equal((await bindIndexBudgetOwnerWithClient(f.client, ordinary, "ledger")).ok, false);
  assert.equal(f.inserts(), 0);
  assert.throws(() => assertGenericCheckpointAccess("index-model-budget-binding-v1:target"), /dedicated owner/);
});
