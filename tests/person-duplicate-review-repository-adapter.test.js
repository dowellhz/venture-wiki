"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  readPersonDuplicateReviewState,
  resolvePersonDuplicateReview,
  writePersonDuplicateReviewRun
} = require("../person/services/person-duplicate-review-repository-adapter.js");

test("person duplicate review adapter prefers the dedicated repository", async () => {
  let legacyReads = 0;
  const state = await readPersonDuplicateReviewState({
    store: {
      isEnabled: () => true,
      readPersonDuplicateReviewState: async () => ({
        runId: "run_1",
        lastRunAt: "2026-10-06T00:00:00.000Z"
      }),
      readAppStateValue: async () => {
        legacyReads += 1;
        return { runId: "legacy" };
      }
    }
  });

  assert.equal(state.runId, "run_1");
  assert.equal(legacyReads, 0);
});

test("person duplicate review adapter never falls back after PostgreSQL migration", async () => {
  let legacyReads = 0;
  const state = await readPersonDuplicateReviewState({
    store: {
      isEnabled: () => true,
      readPersonDuplicateReviewState: async () => ({ reviewQueue: [], resolvedReviews: [] }),
      readAppStateValue: async () => {
        legacyReads += 1;
        return { runId: "legacy" };
      }
    }
  });

  assert.deepEqual(state, { reviewQueue: [], resolvedReviews: [] });
  assert.equal(legacyReads, 0);
});

test("person duplicate review adapter fails closed when an enabled Postgres store lacks dedicated capabilities", async () => {
  const store = {
    isEnabled: () => true,
    readAppStateValue: async () => ({ runId: "legacy" }),
    writeAppStateValue: async () => ({ ok: true })
  };

  await assert.rejects(
    readPersonDuplicateReviewState({ store }),
    /repository reader is required/
  );
  await assert.rejects(
    writePersonDuplicateReviewRun({ store, payload: { runId: "run_1" } }),
    /repository writer is required/
  );
  await assert.rejects(
    resolvePersonDuplicateReview({ store, payload: { pairKey: "a::b" }, legacyState: {} }),
    /repository resolver is required/
  );
});

test("person duplicate review adapter preserves explicit local app-state compatibility", async () => {
  const appState = {};
  const store = {
    readAppStateValue: async (key, fallback) => appState[key] || fallback,
    writeAppStateValue: async (key, value) => {
      appState[key] = value;
      return { ok: true };
    }
  };

  await writePersonDuplicateReviewRun({
    store,
    payload: { runId: "local_run", reviewQueue: [] }
  });
  const resolved = await resolvePersonDuplicateReview({
    store,
    payload: { pairKey: "person_a::person_b", action: "keep_separate" },
    legacyState: { runId: "local_run", reviewQueue: [], resolvedReviews: [{ pairKey: "person_a::person_b" }] }
  });
  const state = await readPersonDuplicateReviewState({ store });

  assert.equal(resolved.storage, "local_app_state");
  assert.equal(state.runId, "local_run");
  assert.equal(state.resolvedReviews.length, 1);
});

test("person duplicate review adapter delegates resolution to the dedicated repository", async () => {
  const calls = [];
  const result = await resolvePersonDuplicateReview({
    store: {
      isEnabled: () => true,
      resolvePersonDuplicateReviewItem: async (payload) => {
        calls.push(payload);
        return { ok: true };
      }
    },
    payload: { pairKey: "person_a::person_b", action: "keep_separate" },
    legacyState: { shouldNotPersist: true }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [{ pairKey: "person_a::person_b", action: "keep_separate" }]);
});
