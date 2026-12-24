"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createTaskArtifactCheckpoint } = require("../shared/task-artifact-checkpoint.js");
test("shared artifact reader validates inline results and never substitutes missing external artifacts", async () => {
  const validate = value => { if (typeof value?.text !== "string") throw new Error("invalid text"); };
  const inline = createTaskArtifactCheckpoint({ taskId: "t", requestKey: "r", validate, checkpoint: { restore: () => ({ text: null }) } });
  await assert.rejects(inline.restore(), /invalid text/);
  const missing = createTaskArtifactCheckpoint({ taskId: "t", requestKey: "r", validate,
    checkpoint: { restore: () => ({ artifactStorage: "task-artifact-v1", reference: {} }) }, store: { read: async () => ({ ok: false, error: "unavailable" }) } });
  await assert.rejects(missing.restore(), /unavailable/);
});
