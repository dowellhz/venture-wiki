"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createQueuedEntryPresentationArtifact,
  transitionEntryPresentationArtifact
} = require("../report/pptx/entry-presentation-artifact-state-machine.js");

test("presentation artifact state machine enforces durable lifecycle", () => {
  const now = () => "2026-08-02T00:00:00.000Z";
  const queued = createQueuedEntryPresentationArtifact({ id: "a1" }, { now });
  const running = transitionEntryPresentationArtifact(queued, "running", {}, { now });
  const ready = transitionEntryPresentationArtifact(running, "ready", { pptxPath: "x.pptx" }, { now });
  const stale = transitionEntryPresentationArtifact(ready, "stale", {}, { now });

  assert.equal(queued.status, "queued");
  assert.equal(ready.readyAt, now());
  assert.equal(stale.staleAt, now());
  assert.equal(transitionEntryPresentationArtifact(ready, "queued", {}, { now }).status, "queued");
  assert.equal(transitionEntryPresentationArtifact(stale, "queued", {}, { now }).status, "queued");
});
