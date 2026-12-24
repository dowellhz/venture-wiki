"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { lockRadarCandidateExecution } = require("../storage/postgres/radar/postgres-radar-candidate-execution-guard.js");

test("candidate execution guard locks before checking current clock and requires exact version and owner", async () => {
  const row = { candidate_key: "candidate", version: 2 };
  const tx = { query: async (sql, params) => {
    assert.match(sql, /AS MATERIALIZED/);
    assert.match(sql, /FOR UPDATE/);
    assert.match(sql, /lease_expires_at > clock_timestamp\(\)/);
    assert.match(sql, /workflow_outcome NOT IN/);
    assert.deepEqual(params, ["candidate", 2, "lease", ["correct_name", "review_retained_draft", "evaluate_manual_evidence", "archive_expired_draft_candidate"]]);
    return { rows: [row] };
  } };
  assert.equal((await lockRadarCandidateExecution(tx, { candidateKey: "candidate", version: 2, leaseId: "lease" })).row, row);
  assert.equal((await lockRadarCandidateExecution(tx, { candidateKey: "candidate", version: 0, leaseId: "lease" })).code, "RADAR_CANDIDATE_LEASE_LOST");
  assert.equal((await lockRadarCandidateExecution({ query: async () => ({ rows: [] }) },
    { candidateKey: "candidate", version: 2, leaseId: "lease" })).ok, false);
});
