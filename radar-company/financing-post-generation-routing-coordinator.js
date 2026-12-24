"use strict";

function createFinancingPostGenerationRoutingCoordinator({
  workCoordinator,
  routingService,
  failureService,
  audit,
  now = () => new Date()
} = {}) {
  async function route(candidate, { draftId = "", jobId = "" } = {}, config = {}) {
    if (!workCoordinator?.claimCandidate) {
      const routing = await routingService.routeRetainedDraftCandidate(candidate, { draftId, jobId }, config);
      return { candidate, routing, deferred: false };
    }
    const claimed = await workCoordinator.claimCandidate(candidate, "post_generation_routing", {
      leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
    });
    if (!claimed.ok || !claimed.claimed) {
      await recordDeferred(candidate, draftId, jobId, claimed.error || "候选正在由其他执行者处理");
      return { candidate, routing: null, deferred: true };
    }
    return routeClaimedCandidate(candidate, claimed.claim, { draftId, jobId }, config);
  }

  async function finalizeFailure(candidate, reason, config, options = {}) {
    if (!workCoordinator?.claimCandidate) {
      const retry = await failureService.handleCandidateAutoIngestFailure(candidate, reason, config, options);
      return { candidate, retry, deferred: false };
    }
    const claimed = await workCoordinator.claimCandidate(candidate, "post_generation_finalize", {
      leaseDurationMs: config.autoIngestCandidateWorkLeaseMs
    });
    if (!claimed.ok || !claimed.claimed) {
      await recordDeferred(candidate, candidate.autoIngestDraftId || "", candidate.autoIngestJobId || "",
        claimed.error || "候选正在由其他执行者处理");
      return { candidate, retry: null, deferred: true };
    }
    const activeCandidate = claimed.claim?.candidate || candidate;
    let retry;
    let failureError = null;
    try {
      retry = await failureService.handleCandidateAutoIngestFailure(activeCandidate, reason, config, options);
    } catch (error) {
      failureError = error;
    }
    const released = await workCoordinator.releaseCandidate(claimed.claim, {
      status: failureError ? "failed" : "completed",
      outcome: failureError ? "failure_persistence_error" : (retry?.status || "failed"),
      checkpoint: {
        step: failureError ? "post_generation_failure_persistence_failed" : "post_generation_failure_finalized",
        reason: failureError?.message || reason,
        completedAt: now().toISOString()
      }
    });
    if (!released.ok) {
      await recordDeferred(candidate, candidate.autoIngestDraftId || "", candidate.autoIngestJobId || "",
        released.error || "候选失败状态租约释放失败");
      return { candidate, retry: null, deferred: true };
    }
    Object.assign(candidate, released.claim?.candidate || activeCandidate);
    if (failureError) throw failureError;
    return { candidate, retry, deferred: false };
  }

  async function routeClaimedCandidate(candidate, claim, { draftId, jobId }, config) {
    const activeCandidate = claim?.candidate || candidate;
    let routing;
    let routingError = null;
    try {
      routing = await routingService.routeRetainedDraftCandidate(activeCandidate, { draftId, jobId }, config);
    } catch (error) {
      routingError = error;
    }
    const released = await workCoordinator.releaseCandidate(claim, {
      status: routingError ? "failed" : "completed",
      outcome: routingError ? "routing_error" : (routing.routed ? "archived" : (routing.disposition || "unknown")),
      checkpoint: {
        step: routingError ? "post_generation_routing_failed" : "post_generation_routing_completed",
        draftId,
        jobId,
        disposition: routing?.disposition || "unknown",
        reason: routingError?.message || routing?.reason || "",
        completedAt: now().toISOString()
      }
    });
    if (!released.ok) {
      await recordDeferred(candidate, draftId, jobId, released.error || "候选路由租约释放失败");
      return { candidate, routing: null, deferred: true };
    }
    Object.assign(candidate, released.claim?.candidate || activeCandidate);
    if (routingError) throw routingError;
    return { candidate, routing, deferred: false };
  }

  async function recordDeferred(candidate, draftId, jobId, reason) {
    await audit.record("financing.radar.candidate.post_generation_routing_deferred", {
      actor: "融资雷达后台",
      candidateId: candidate.id || "",
      companyName: candidate.companyName || "",
      draftId,
      jobId,
      reason
    });
  }

  return { finalizeFailure, route };
}

module.exports = { createFinancingPostGenerationRoutingCoordinator };
