"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildDraftRecord,
  normalizeGenerationState
} = require("../ingest-pipeline/source-draft-builder.js");

test("new ingest drafts always receive an explicit initial status", () => {
  const ready = buildDraft({ material: {} });
  const blocked = buildDraft({ material: { autoPublishEligible: false } });

  assert.equal(ready.status, "草稿");
  assert.equal(blocked.status, "blocked");
});

test("isolated generation timeouts remain degraded across the draft boundary", () => {
  assert.deepEqual(normalizeGenerationState({
    status: "degraded",
    timeoutFailures: 1,
    open: false
  }), {
    status: "degraded",
    timeoutFailures: 1,
    circuitOpen: false,
    budgetExceeded: false,
    maxConsecutiveTimeouts: 0
  });
});

function buildDraft({ material }) {
  return buildDraftRecord({
    draftId: "draft_status",
    title: "行业研究",
    type: "行业",
    summary: "摘要",
    companyIntro: "正文",
    sections: {},
    material,
    options: {},
    sourceId: "source_status",
    analysis: {},
    createdAt: "2026-08-02T00:00:00.000Z"
  });
}
