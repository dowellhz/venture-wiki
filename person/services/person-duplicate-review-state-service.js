const { Result } = require("../../shared/result.js");
const { buildPairKey } = require("./person-duplicate-judge-worker-service.js");
const {
  DEFAULT_WORKER_STATE_KEY,
  readPersonDuplicateReviewState,
  resolvePersonDuplicateReview
} = require("./person-duplicate-review-repository-adapter.js");

const DEFAULT_REVIEW_HISTORY_LIMIT = 500;

function createPersonDuplicateReviewStateService({
  postgresWikiStore,
  personDuplicateMergeService,
  appendAuditEvent = async () => {},
  readClientStateForResponse = async () => ({}),
  workerStateKey = DEFAULT_WORKER_STATE_KEY,
  reviewHistoryLimit = DEFAULT_REVIEW_HISTORY_LIMIT
} = {}) {
  async function attachReviewState(state = {}) {
    const pending = await readPendingReviewState();
    return {
      ...state,
      personDuplicateReviewQueue: pending.reviewQueue,
      personDuplicateReviewSummary: pending.summary
    };
  }

  async function readPendingReviewState() {
    const workerState = await readWorkerState();
    return {
      reviewQueue: normalizeReviewQueue(workerState.reviewQueue || []),
      summary: workerState.summary || null
    };
  }

  async function readWorkerState() {
    return readPersonDuplicateReviewState({
      store: postgresWikiStore,
      resolvedLimit: reviewHistoryLimit,
      workerStateKey
    });
  }

  async function listPendingReviews() {
    const workerState = await readWorkerState();
    return normalizeReviewQueue(workerState.reviewQueue || []);
  }

  async function resolveReview({ reviewId = "", action = "", actor = "当前用户" } = {}) {
    let workerState;
    try {
      workerState = await readWorkerState();
    } catch (error) {
      return Result.fail(error);
    }
    const reviewQueue = normalizeReviewQueue(workerState.reviewQueue || []);
    const resolvedReviews = Array.isArray(workerState.resolvedReviews) ? workerState.resolvedReviews : [];
    const safeReviewId = String(reviewId || "").trim();
    const review = reviewQueue.find((item) => item.id === safeReviewId);
    if (!review) {
      return {
        ok: false,
        error: "Review item not found",
        state: await readClientStateForResponse()
      };
    }

    let mergeResult = null;
    if (action === "merge") {
      if (!personDuplicateMergeService?.mergeDuplicatePair) return Result.fail("人物合并服务未启用");
      const survivorId = resolveReviewSurvivorId(review);
      const duplicateId = survivorId === review.left?.id ? review.right?.id : review.left?.id;
      mergeResult = await personDuplicateMergeService.mergeDuplicatePair({
        survivorId,
        duplicateId,
        decision: review.decision || {},
        actor,
        humanConfirmed: true,
        dryRun: false
      });
      if (!mergeResult?.ok) {
        return {
          ok: false,
          error: mergeResult?.error || "人物合并失败",
          state: await readClientStateForResponse()
        };
      }
    }

    const nextReviewQueue = reviewQueue
      .filter((item) => item.id !== safeReviewId)
      .map(stripReviewId);
    const nextResolvedReviews = [
      ...resolvedReviews,
      {
        pairKey: safeReviewId,
        action,
        actor,
        resolvedAt: new Date().toISOString(),
        leftId: review.left?.id || "",
        rightId: review.right?.id || "",
        leftTitle: review.left?.title || "",
        rightTitle: review.right?.title || "",
        decision: review.decision || {},
        mergeResult: action === "merge" ? summarizeResolvedMergeResult(mergeResult) : null
      }
    ].slice(-reviewHistoryLimit);
    const nextWorkerState = {
      ...workerState,
      reviewQueue: nextReviewQueue,
      resolvedReviews: nextResolvedReviews,
      summary: {
        ...(workerState.summary || {}),
        queuedForReview: nextReviewQueue.length
      },
      lastReviewedAt: new Date().toISOString()
    };
    let resolution;
    try {
      resolution = await resolvePersonDuplicateReview({
        store: postgresWikiStore,
        payload: {
          pairKey: safeReviewId,
          action,
          actor,
          resolvedAt: nextResolvedReviews.at(-1).resolvedAt,
          mergeResult: action === "merge" ? summarizeResolvedMergeResult(mergeResult) : null
        },
        legacyState: nextWorkerState,
        workerStateKey
      });
    } catch (error) {
      return Result.fail(error);
    }
    if (!resolution?.ok) {
      return {
        ok: false,
        error: resolution?.error || "Review item is no longer pending",
        state: await readClientStateForResponse()
      };
    }
    await appendAuditEvent("person.duplicate_review.resolved", {
      actor,
      reviewId: safeReviewId,
      action,
      leftId: review.left?.id || "",
      rightId: review.right?.id || "",
      confidence: Number(review.decision?.confidence || 0)
    });
    return {
      ok: true,
      action,
      reviewId: safeReviewId,
      mergeResult: action === "merge" ? summarizeResolvedMergeResult(mergeResult) : null,
      state: await readClientStateForResponse()
    };
  }

  return { attachReviewState, listPendingReviews, readPendingReviewState, resolveReview };
}

function normalizeReviewQueue(queue = []) {
  return (Array.isArray(queue) ? queue : []).map((item) => ({
    ...item,
    id: buildReviewId(item)
  })).filter((item) => item.id);
}

function buildReviewId(item = {}) {
  return buildPairKey(item.left?.id, item.right?.id);
}

function stripReviewId(item = {}) {
  const { id, ...rest } = item || {};
  return rest;
}

function resolveReviewSurvivorId(review = {}) {
  const survivorId = String(review.decision?.survivorId || "").trim();
  if (survivorId === review.left?.id || survivorId === review.right?.id) return survivorId;
  return review.left?.id || review.right?.id || "";
}

function summarizeResolvedMergeResult(result = {}) {
  return {
    survivorId: result.survivor?.id || "",
    duplicateId: result.duplicate?.id || "",
    mergedCompanyCount: Number(result.mergedCompanyCount || 0),
    changedCompanyIds: Array.isArray(result.changedCompanyIds) ? result.changedCompanyIds : []
  };
}

module.exports = { createPersonDuplicateReviewStateService };
