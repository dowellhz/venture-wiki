"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRadarLateArtifactAdminService } = require("../radar-company/radar-late-artifact-admin-service.js");

test("late artifact admin reader fails closed without the PostgreSQL capability", async () => {
  const service = createRadarLateArtifactAdminService({ store: { isEnabled: () => false } });
  const result = await service.read({ taskId: "task", requestKey: "a".repeat(64) });
  assert.equal(result.code, "RADAR_LATE_ARTIFACT_UNAVAILABLE");
  assert.equal(result.retryable, false);
});

test("late artifact admin reader forwards only the immutable selector", async () => {
  let selector;
  const service = createRadarLateArtifactAdminService({ store: {
    isEnabled: () => true,
    readLateRadarModelArtifact: async value => { selector = value; return { ok: true, readOnly: true }; }
  } });
  const result = await service.read({ taskId: "task", requestKey: "a".repeat(64), ignored: "field" });
  assert.equal(result.ok, true);
  assert.deepEqual(selector, { taskId: "task", requestKey: "a".repeat(64) });
});
