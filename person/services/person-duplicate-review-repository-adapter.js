"use strict";

const DEFAULT_WORKER_STATE_KEY = "personDuplicateJudgeWorker";

async function readPersonDuplicateReviewState({
  store,
  resolvedLimit,
  workerStateKey = DEFAULT_WORKER_STATE_KEY,
  allowLegacyFallback = true
} = {}) {
  if (!store) return {};
  if (typeof store.readPersonDuplicateReviewState === "function") {
    const durable = await store.readPersonDuplicateReviewState({
      ...(resolvedLimit == null ? {} : { resolvedLimit })
    }) || {};
    if (hasPersistedReviewState(durable) || !allowLegacyFallback || isPostgresEnabled(store)) return durable;
  } else if (isPostgresEnabled(store)) {
    throw new Error("Person duplicate review repository reader is required");
  }

  if (!allowLegacyFallback || typeof store.readAppStateValue !== "function") return {};
  return await store.readAppStateValue(workerStateKey, {}) || {};
}

async function writePersonDuplicateReviewRun({
  store,
  payload,
  workerStateKey = DEFAULT_WORKER_STATE_KEY
} = {}) {
  requireStore(store);
  if (typeof store.writePersonDuplicateReviewRun === "function") {
    return store.writePersonDuplicateReviewRun(payload);
  }
  if (isPostgresEnabled(store)) {
    throw new Error("Person duplicate review repository writer is required");
  }
  if (typeof store.writeAppStateValue !== "function") {
    throw new Error("Person duplicate review storage is required");
  }
  return store.writeAppStateValue(workerStateKey, payload);
}

async function resolvePersonDuplicateReview({
  store,
  payload,
  legacyState,
  workerStateKey = DEFAULT_WORKER_STATE_KEY
} = {}) {
  requireStore(store);
  if (typeof store.resolvePersonDuplicateReviewItem === "function") {
    return store.resolvePersonDuplicateReviewItem(payload);
  }
  if (isPostgresEnabled(store)) {
    throw new Error("Person duplicate review repository resolver is required");
  }
  if (typeof store.writeAppStateValue !== "function") {
    throw new Error("Person duplicate review storage is required");
  }
  await store.writeAppStateValue(workerStateKey, legacyState);
  return { ok: true, storage: "local_app_state" };
}

function hasPersistedReviewState(state = {}) {
  return Boolean(
    state.runId
    || (Array.isArray(state.reviewQueue) && state.reviewQueue.length)
    || (Array.isArray(state.resolvedReviews) && state.resolvedReviews.length)
  );
}

function isPostgresEnabled(store) {
  return typeof store?.isEnabled === "function" && store.isEnabled() === true;
}

function requireStore(store) {
  if (!store) throw new Error("store is required");
}

module.exports = {
  DEFAULT_WORKER_STATE_KEY,
  hasPersistedReviewState,
  readPersonDuplicateReviewState,
  resolvePersonDuplicateReview,
  writePersonDuplicateReviewRun
};
