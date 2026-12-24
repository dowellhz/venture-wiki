"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");

const DEFAULT_CANDIDATE_WORK_LEASE_MS = 15 * 60 * 1000;

function createFinancingRadarCandidateWorkCoordinator({ store, id, now } = {}) {
  const durable = Boolean(
    store?.isEnabled?.()
    && store?.claimFinancingRadarCandidateWork
    && store?.checkpointFinancingRadarCandidateWork
    && store?.releaseFinancingRadarCandidateWork
  );
  const createId = id || ((prefix) => `${prefix}_${Date.now().toString(36)}`);
  const nowMs = now || (() => Date.now());

  async function claimCandidate(candidate, purpose, options = {}) {
    if (!durable) {
      return Result.ok({ claimed: true, durable: false, claim: { candidate, work: null } });
    }
    try {
      const claim = await retryStoreCall(() => store.claimFinancingRadarCandidateWork([candidate], {
        leaseId: createId("radar_candidate_lease"),
        leaseDurationMs: leaseDuration(options),
        nowMs: nowMs(),
        purpose
      }));
      return Result.ok({ claimed: Boolean(claim), durable: true, claim });
    } catch (error) {
      return Result.fail(error, { claimed: false, durable: true, claim: null });
    }
  }

  async function checkpointCandidate(claim, checkpoint, options = {}) {
    if (!claim?.work) return Result.ok({ claim, durable: false });
    try {
      const updated = await retryStoreCall(() => store.checkpointFinancingRadarCandidateWork(
        claim.work,
        checkpoint,
        { leaseDurationMs: leaseDuration(options), nowMs: nowMs(), ...(options.candidateSourcePatch ? { candidateSourcePatch: options.candidateSourcePatch } : {}) }
      ));
      if (!updated) return Result.fail("融资雷达候选租约已失效", { claim: null, durable: true });
      return Result.ok({ claim: updated, durable: true });
    } catch (error) {
      return Result.fail(error, { claim: null, durable: true });
    }
  }

  async function releaseCandidate(claim, input = {}) {
    if (!claim?.work) {
      return Result.ok({
        durable: false,
        claim: {
          ...claim,
          candidate: { ...(claim?.candidate || {}), ...(input.candidatePatch || {}) }
        }
      });
    }
    try {
      const released = await retryStoreCall(() => store.releaseFinancingRadarCandidateWork(
        claim.work,
        input,
        { nowMs: nowMs() }
      ));
      if (!released) return Result.fail("融资雷达候选租约释放失败：owner 或 version 已变化", {
        claim: null,
        durable: true
      });
      return Result.ok({ claim: released, durable: true });
    } catch (error) {
      return Result.fail(error, { claim: null, durable: true });
    }
  }

  return {
    claimCandidate,
    checkpointCandidate,
    isDurable: () => durable,
    releaseCandidate
  };
}

async function retryStoreCall(operation) {
  const run = withRetry(operation, {
    maxAttempts: 3,
    baseDelayMs: 20,
    backoff: "exponential",
    shouldRetry: (error) => !/租约已失效|owner|version/i.test(String(error?.message || error || ""))
  });
  return run();
}

function leaseDuration(options = {}) {
  const value = Number(options.leaseDurationMs);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_CANDIDATE_WORK_LEASE_MS;
}

module.exports = {
  DEFAULT_CANDIDATE_WORK_LEASE_MS,
  createFinancingRadarCandidateWorkCoordinator
};
