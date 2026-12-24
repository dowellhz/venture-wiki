"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lockRemediationDispatchParent, checkRemediationDispatchCandidate } = require("../storage/postgres/quality/postgres-remediation-dispatch-guard.js");
const lease = { jobId: "parent", leaseId: "owner" };
const command = { entryId: "e", findingId: "f" };
test("repair handoff validates the persisted parent type and target, never a payload assertion", async () => {
  for (const row of [null, { job_type: "wiki-lint-remediation", payload: {} },
    { job_type: "wiki-lint", payload: { entryIds: ["other"] } }, { job_type: "wiki-lint", payload: { entryIds: "e" } },
    { job_type: "wiki-lint-research", payload: { findingId: "other" } }, { job_type: "wiki-lint", payload: { entryId: "other" } }]) {
    const client = { query: async sql => ({ rows: sql.includes("execution_owner") ? [{ id: "parent" }] : row ? [row] : [] }) };
    assert.equal((await lockRemediationDispatchParent(client, lease, command)).code, "REMEDIATION_DISPATCH_OWNER_REQUIRED");
  }
  const row = { id: "parent", job_type: "wiki-lint-research", payload: { findingId: "f" } };
  const client = { query: async sql => ({ rows: sql.includes("execution_owner") ? [{ id: "parent" }] : [row] }) };
  assert.equal((await lockRemediationDispatchParent(client, lease, command)).parent, row);
  assert.equal((await lockRemediationDispatchParent(client, null, command)).ok, false);
  assert.equal((await lockRemediationDispatchParent({ query: () => assert.fail() }, undefined, command)).ok, true);
  assert.equal(checkRemediationDispatchCandidate({ id: "parent", job_type: "ingest-materials" }, { autoIngestJobId: "other" }).ok, false);
  assert.equal(checkRemediationDispatchCandidate({ id: "parent", job_type: "ingest-materials" }, { autoIngestJobId: "parent" }).ok, true);
});
