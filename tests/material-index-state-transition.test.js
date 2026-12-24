"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { planMaterialIndexState } = require("../ingest/material/material-index-state-transition.js");
const { runMaterialVectorIndexJob } = require("../ingest/material/material-vector-index-job.js");
const lease = { jobId: "job", leaseId: "lease" };
for (const status of ["succeeded", "failed", "skipped"]) {
  test(`index terminal ${status} is immutable within one execution and identical replay succeeds`, () => {
    const saved = { jobId: "job", executionLeaseId: "lease", status, documents: 3 };
    const copy = structuredClone(saved);
    assert.equal(planMaterialIndexState(saved, saved, lease).replayed, true);
    for (const nextStatus of ["running", "succeeded", "failed", "skipped"]) {
      assert.equal(planMaterialIndexState(saved, { ...saved, status: nextStatus, documents: 4 }, lease).code, "INDEX_STATE_TERMINAL");
    }
    assert.deepEqual(saved, copy);
    assert.equal(planMaterialIndexState(saved, { ...saved, status: "running" }, { ...lease, leaseId: "new" }).state.executionLeaseId, "new");
  });
}
for (const mode of ["throws", "negative", "missing"]) {
  test(`completion receipt ${mode} does not overwrite possibly committed success`, async () => {
    const writes = [];
    await assert.rejects(runMaterialVectorIndexJob({
      job: { id: "job", payload: { sourceId: "source", archivePath: "/archive" } }, context: { executionLease: lease },
      materialVectorIndexer: { indexArchivedMaterial: async () => ({ ok: true }) },
      writeSourceVectorIndexState: async (_id, value) => {
        writes.push(value.status);
        if (writes.length === 1) return { ok: true };
        if (mode === "throws") throw new Error("commit receipt lost");
        if (mode === "negative") return { ok: false, code: "INDEX_STATE_WRITE_UNCONFIRMED" };
      }
    }));
    assert.deepEqual(writes, ["running", "succeeded"]);
  });
}
