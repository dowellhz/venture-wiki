"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { startDraftRetentionDrain } = require("../server/server-lifecycle.js");

test("server draft retention runs immediately and schedules the next pass", async () => {
  const calls = [];
  const timers = [];
  const lifecycle = startDraftRetentionDrain({
    staleDraftArchivalService: {
      archiveExpiredDrafts: async (config) => {
        calls.push(config);
        return { ok: true, archived: 2 };
      }
    },
    config: { maxAgeDays: "7", maxPerRun: "500" },
    setIntervalImpl: (run, intervalMs) => {
      timers.push({ run, intervalMs });
      return { unref() {} };
    }
  });

  await lifecycle.initial;

  assert.deepEqual(calls, [{ maxAgeDays: "7", maxPerRun: "500" }]);
  assert.equal(timers[0].intervalMs, 60 * 60 * 1000);
});

test("server draft retention is disabled without an archival service", () => {
  assert.equal(startDraftRetentionDrain(), null);
});
