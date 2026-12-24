"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingPostGenerationRoutingCoordinator
} = require("../radar-company/financing-post-generation-routing-coordinator.js");

test("post-generation routing coordinator routes and releases with authoritative ownership", async () => {
  const candidate = { id: "candidate_1", companyName: "测试公司" };
  const claimedCandidate = { ...candidate, workflowWork: { leaseId: "lease_1", version: 2 } };
  const releasedCandidate = { ...claimedCandidate, workflowWork: { leaseId: "", version: 3 } };
  const releases = [];
  const coordinator = createFinancingPostGenerationRoutingCoordinator({
    workCoordinator: {
      claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate: claimedCandidate, work: {} } }),
      releaseCandidate: async (_claim, input) => {
        releases.push(input);
        return { ok: true, claim: { candidate: releasedCandidate } };
      }
    },
    routingService: {
      routeRetainedDraftCandidate: async (active) => {
        assert.equal(active, claimedCandidate);
        return { routed: true, disposition: "overseas" };
      }
    },
    audit: { record: async () => {} },
    now: () => new Date("2026-10-01T03:00:00.000Z")
  });

  const result = await coordinator.route(candidate, { draftId: "draft_1", jobId: "job_1" }, {});

  assert.equal(result.deferred, false);
  assert.equal(result.candidate, candidate);
  assert.deepEqual(candidate.workflowWork, releasedCandidate.workflowWork);
  assert.equal(releases[0].status, "completed");
  assert.equal(releases[0].outcome, "archived");
  assert.equal(releases[0].checkpoint.completedAt, "2026-10-01T03:00:00.000Z");
});

test("post-generation routing coordinator defers without routing when ownership is busy", async () => {
  const audits = [];
  let routingCalls = 0;
  const coordinator = createFinancingPostGenerationRoutingCoordinator({
    workCoordinator: {
      claimCandidate: async () => ({ ok: true, claimed: false, claim: null })
    },
    routingService: {
      routeRetainedDraftCandidate: async () => { routingCalls += 1; }
    },
    audit: { record: async (...args) => audits.push(args) }
  });

  const result = await coordinator.route({ id: "candidate_busy" }, { draftId: "draft_busy", jobId: "job_busy" });

  assert.equal(result.deferred, true);
  assert.equal(routingCalls, 0);
  assert.equal(audits[0][0], "financing.radar.candidate.post_generation_routing_deferred");
});

test("post-generation routing coordinator releases ownership after an exception", async () => {
  const releases = [];
  const candidate = { id: "candidate_error" };
  const coordinator = createFinancingPostGenerationRoutingCoordinator({
    workCoordinator: {
      claimCandidate: async () => ({ ok: true, claimed: true, claim: { candidate, work: {} } }),
      releaseCandidate: async (_claim, input) => {
        releases.push(input);
        return { ok: true, claim: { candidate } };
      }
    },
    routingService: {
      routeRetainedDraftCandidate: async () => { throw new Error("routing unavailable"); }
    },
    audit: { record: async () => {} }
  });

  await assert.rejects(coordinator.route(candidate, { draftId: "draft_error", jobId: "job_error" }), /routing unavailable/);
  assert.equal(releases[0].status, "failed");
  assert.equal(releases[0].outcome, "routing_error");
});

test("post-generation routing coordinator finalizes failure under a candidate lease", async () => {
  const stale = { id: "candidate_failure", autoIngestJobId: "job_failure" };
  const active = { ...stale, workflowWork: { leaseId: "lease_failure", version: 7 } };
  const releases = [];
  const coordinator = createFinancingPostGenerationRoutingCoordinator({
    workCoordinator: {
      claimCandidate: async (_candidate, purpose) => {
        assert.equal(purpose, "post_generation_finalize");
        return { ok: true, claimed: true, claim: { candidate: active, work: {} } };
      },
      releaseCandidate: async (_claim, input) => {
        releases.push(input);
        return { ok: true, claim: { candidate: active } };
      }
    },
    failureService: {
      handleCandidateAutoIngestFailure: async (candidate, reason) => {
        assert.equal(candidate, active);
        assert.equal(reason, "质量门未通过");
        return { status: "failed", recovery: "retained-draft" };
      }
    },
    audit: { record: async () => {} }
  });

  const result = await coordinator.finalizeFailure(stale, "质量门未通过", {}, {});

  assert.equal(result.deferred, false);
  assert.equal(result.retry.recovery, "retained-draft");
  assert.equal(releases[0].outcome, "failed");
  assert.equal(releases[0].checkpoint.step, "post_generation_failure_finalized");
});
