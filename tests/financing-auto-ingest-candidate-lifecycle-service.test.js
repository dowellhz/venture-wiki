"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingAutoIngestCandidateLifecycleService
} = require("../radar-company/financing-auto-ingest-candidate-lifecycle-service.js");
const {
  createFinancingRadarCandidateWorkCoordinator
} = require("../radar-company/financing-radar-candidate-work-coordinator.js");

test("immediate successful publication keeps historical content attempts", async () => {
  const candidate = { id: "candidate", companyName: "示例科技", autoIngestAttempts: 1 };
  let saved = { ...candidate };
  const service = createFinancingAutoIngestCandidateLifecycleService({
    id: () => "job", identityService: { prepareCandidate: async () => ({ ok: true, candidate }) },
    markCandidateAutoIngest: async (_candidate, patch) => { saved = { ...saved, ...patch }; },
    trigger: { triggerIngestPipeline: async () => ({ ok: true, autoApproved: true, entryId: "entry" }) },
    failureService: { handleCandidateAutoIngestFailure: async () => assert.fail("publication must succeed") },
    reconciler: {}, audit: { record: async () => {} },
    workCoordinator: createFinancingRadarCandidateWorkCoordinator({ id: () => "lease" })
  });
  assert.equal((await service.enqueueCandidate(candidate, {})).outcome, "published");
  assert.equal(saved.autoIngestAttempts, 1);
  assert.equal(saved.autoIngestStatus, "succeeded");
});

test("candidate lifecycle returns deferred candidates to evidence-ready state", async () => {
  const candidate = { id: "candidate_1", companyName: "示例科技" };
  const patches = [];
  const audits = [];
  const service = createFinancingAutoIngestCandidateLifecycleService({
    id: () => "job_1",
    identityService: { prepareCandidate: async () => ({ ok: true, candidate }) },
    markCandidateAutoIngest: async (_candidate, patch) => patches.push(patch),
    trigger: {
      triggerIngestPipeline: async sentCandidate => {
        assert.equal(sentCandidate.autoIngestTaskId, patches[0].autoIngestTaskId);
        assert.match(sentCandidate.autoIngestTaskId, /^financing-radar:v1:/);
        return { deferred: true, reason: "queue-full" };
      }
    },
    failureService: {
      handleCandidateAutoIngestFailure: async () => assert.fail("deferred work must not be recorded as a failure")
    },
    reconciler: {},
    audit: { record: async (event) => audits.push(event) },
    workCoordinator: createFinancingRadarCandidateWorkCoordinator({ id: () => "lease_1" })
  });

  await service.enqueueCandidate(candidate, {});

  assert.equal(patches[0].workflow.stage, "ingest_queued");
  assert.equal(patches[1].workflow.stage, "ready_for_ingest");
  assert.equal(patches[1].autoIngestError, "queue-full");
  assert.deepEqual(audits, ["financing.radar.auto_ingest.deferred"]);
});

test("candidate lifecycle persists the ingest job checkpoint before releasing a durable lease", async () => {
  const candidate = { id: "candidate_1", companyName: "示例科技" };
  const calls = [];
  const claim = {
    candidate,
    work: { candidateKey: "candidate_1", version: 1, leaseId: "lease_1" }
  };
  const checkpointedClaim = {
    candidate,
    work: { candidateKey: "candidate_1", version: 2, leaseId: "lease_1" }
  };
  const service = createFinancingAutoIngestCandidateLifecycleService({
    id: () => "job_1",
    identityService: { prepareCandidate: async () => ({ ok: true, candidate }) },
    markCandidateAutoIngest: async () => {},
    trigger: {
      triggerIngestPipeline: async () => ({ queued: true, jobId: "job_ingest_1" })
    },
    failureService: {
      handleCandidateAutoIngestFailure: async () => assert.fail("queued work must not fail")
    },
    reconciler: {},
    audit: { record: async () => {} },
    workCoordinator: {
      claimCandidate: async (_candidate, purpose) => {
        calls.push({ action: "claim", purpose });
        return { ok: true, claimed: true, durable: true, claim };
      },
      checkpointCandidate: async (_claim, checkpoint) => {
        calls.push({ action: "checkpoint", checkpoint });
        return { ok: true, durable: true, claim: checkpointedClaim };
      },
      releaseCandidate: async (releasedClaim, input) => {
        calls.push({ action: "release", releasedClaim, input });
        return { ok: true, durable: true, claim: releasedClaim };
      }
    }
  });

  const result = await service.enqueueCandidate(candidate, {});

  assert.equal(result.outcome, "queued");
  assert.deepEqual(calls.map(({ action }) => action), ["claim", "checkpoint", "release"]);
  assert.equal(calls[0].purpose, "enqueue_ingest");
  assert.equal(calls[1].checkpoint.jobId, "job_1");
  assert.equal(calls[2].releasedClaim.work.version, 2);
  assert.equal(calls[2].input.checkpoint.jobId, "job_ingest_1");
  assert.equal(calls[2].input.outcome, "queued");
});

test("candidate write conflict releases the work claim without triggering ingest or consuming retry budget", async () => {
  const candidate = { id: "candidate", autoIngestJobId: "old" };
  const claim = { candidate, work: { leaseId: "lease", version: 1 } };
  let released;
  const service = createFinancingAutoIngestCandidateLifecycleService({
    id: () => "next-job", identityService: { prepareCandidate: async () => ({ ok: true, candidate }) },
    markCandidateAutoIngest: async () => { throw Object.assign(new Error("changed"), { code: "RADAR_CANDIDATE_WRITE_CONFLICT" }); },
    trigger: { triggerIngestPipeline: async () => assert.fail("obsolete candidate cannot start generation") },
    failureService: { handleCandidateAutoIngestFailure: async () => assert.fail("conflict cannot consume content budget") },
    audit: { record: async () => {} }, workCoordinator: {
      claimCandidate: async () => ({ ok: true, claimed: true, claim }),
      checkpointCandidate: async () => ({ ok: true, claim }),
      releaseCandidate: async (_claim, input) => { released = input; return { ok: true }; }
    }
  });
  const result = await service.enqueueCandidate(candidate, {});
  assert.equal(result.outcome, "superseded");
  assert.equal(released.outcome, "superseded");
  assert.equal(candidate.autoIngestJobId, "old");
});
