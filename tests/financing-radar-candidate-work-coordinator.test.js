"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingRadarCandidateWorkCoordinator
} = require("../radar-company/financing-radar-candidate-work-coordinator.js");

test("candidate work coordinator keeps the local compatibility path available", async () => {
  const candidate = { id: "candidate_1" };
  const coordinator = createFinancingRadarCandidateWorkCoordinator({});

  const claimed = await coordinator.claimCandidate(candidate, "enqueue_ingest");
  const checkpointed = await coordinator.checkpointCandidate(claimed.claim, { step: "prepared" });
  const released = await coordinator.releaseCandidate(checkpointed.claim, { outcome: "queued" });

  assert.equal(claimed.ok, true);
  assert.equal(claimed.claimed, true);
  assert.equal(claimed.durable, false);
  assert.deepEqual(released.claim.candidate, candidate);
});

test("candidate work coordinator rejects a lost durable lease", async () => {
  const store = {
    isEnabled: () => true,
    claimFinancingRadarCandidateWork: async () => ({
      candidate: { id: "candidate_1" },
      work: { candidateKey: "candidate_1", version: 1, leaseId: "lease_1" }
    }),
    checkpointFinancingRadarCandidateWork: async () => null,
    releaseFinancingRadarCandidateWork: async () => null
  };
  const coordinator = createFinancingRadarCandidateWorkCoordinator({
    store,
    id: () => "lease_1",
    now: () => Date.parse("2026-08-01T08:00:00.000Z")
  });

  const claimed = await coordinator.claimCandidate({ id: "candidate_1" }, "enqueue_ingest");
  const checkpointed = await coordinator.checkpointCandidate(claimed.claim, { step: "prepared" });

  assert.equal(claimed.claimed, true);
  assert.equal(claimed.durable, true);
  assert.equal(checkpointed.ok, false);
  assert.match(checkpointed.error, /租约已失效/);
});
