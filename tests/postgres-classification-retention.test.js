"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { classificationRetentionParams, classificationRetentionSql, lockClassificationQueue, tryLockClassificationCleanup } = require("../storage/postgres/company/postgres-classification-retention.js");

test("classification retention is independent from ordinary count and age thresholds", () => {
  const nowMs = Date.parse("2026-09-29T00:00:00.000Z");
  assert.deepEqual(classificationRetentionParams({ nowMs, maxAgeMs: 1, maxCompleted: 0 }), ["2026-08-30T00:00:00.000Z", "2026-09-29T00:00:00.000Z"]);
  assert.equal(classificationRetentionParams({ nowMs, classificationRecoveryRetentionMs: 86400000 })[0], "2026-09-28T00:00:00.000Z");
  assert.match(classificationRetentionSql(), /NOT EXISTS/);
  assert.match(classificationRetentionSql(), /retryDeadline/);
});

test("classification writers and cleanup use the same advisory identity; cleanup does not wait", async () => {
  const calls = [];
  const tx = { query: async (sql, params) => { calls.push({ sql, params }); return { rows: [{ acquired: false }] }; } };
  await lockClassificationQueue(tx);
  assert.equal(await tryLockClassificationCleanup(tx), false);
  assert.deepEqual(calls[0].params, calls[1].params);
  assert.match(calls[0].sql, /lock_shared/);
  assert.match(calls[1].sql, /pg_try_advisory_xact_lock/);
});
