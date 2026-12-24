"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SERVER_RESUMABLE_JOB_TYPES,
  resolveServerResumableJobTypes,
  startPersistedJobRecoveryDrain
} = require("../server/server-lifecycle.js");

test("server recovery modes release migrated content and maintenance jobs independently", () => {
  assert.deepEqual(resolveServerResumableJobTypes("without-content"), [
    "wiki-lint-research"
  ]);
  assert.deepEqual(resolveServerResumableJobTypes("without-maintenance"), [
    "entry-regenerate", "meeting-prep", "meeting-sum"
  ]);
  assert.deepEqual(resolveServerResumableJobTypes("meeting-only"), ["meeting-prep", "meeting-sum"]);
  assert.deepEqual(resolveServerResumableJobTypes("disabled"), []);
  assert.throws(() => resolveServerResumableJobTypes("invalid"), /Unsupported/);
});

test("server periodically retries meeting prep recovery after a startup lease conflict", async () => {
  const calls = [];
  let scheduled = null;
  const recovery = startPersistedJobRecoveryDrain({
    resumePersistedJobs: async (_factory, options) => {
      calls.push(options);
      return calls.length === 1
        ? { ok: true, resumed: [], claimConflicts: ["job-meeting-1"], reconciled: [] }
        : { ok: true, resumed: ["job-meeting-1"], claimConflicts: [], reconciled: [] };
    },
    createPersistedJobRunner: () => async () => ({ ok: true }),
    jobLogger: { info: () => {}, error: () => {} },
    intervalMs: 1234,
    setIntervalImpl: (callback, intervalMs) => {
      scheduled = { callback, intervalMs };
      return { unref() {} };
    }
  });

  await recovery.initial;
  assert.equal(scheduled.intervalMs, 1234);
  assert.ok(calls[0].types.includes("meeting-prep"));
  assert.ok(calls[0].types.includes("meeting-sum"));
  assert.deepEqual(calls[0].types, SERVER_RESUMABLE_JOB_TYPES);
  assert.ok(calls[0].staleRunningMs > 15 * 60 * 1000);

  const retry = await scheduled.callback();
  assert.deepEqual(retry.resumed, ["job-meeting-1"]);
  assert.equal(calls.length, 2);
});

test("persisted job recovery can be narrowed for a dedicated runtime owner", async () => {
  const calls = [];
  const recovery = startPersistedJobRecoveryDrain({
    resumePersistedJobs: async (_factory, options) => {
      calls.push(options);
      return { ok: true, resumed: [], reconciled: [] };
    },
    createPersistedJobRunner: () => async () => ({ ok: true }),
    jobLogger: { info: () => {}, error: () => {} },
    jobTypes: ["meeting-prep", "meeting-sum"],
    setIntervalImpl: () => ({ unref() {} })
  });

  await recovery.initial;

  assert.deepEqual(calls[0].types, ["meeting-prep", "meeting-sum"]);
});

test("server persisted recovery can be fully disabled after all owners migrate", async () => {
  let resumes = 0;
  const recovery = startPersistedJobRecoveryDrain({
    resumePersistedJobs: async () => { resumes += 1; },
    createPersistedJobRunner: () => null,
    jobTypes: []
  });
  assert.deepEqual(await recovery.initial, { ok: true, skipped: true, disabled: true });
  assert.equal(recovery.timer, null);
  assert.equal(resumes, 0);
});
