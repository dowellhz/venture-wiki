"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  isPublishedPaper,
  transitionPaperStatus
} = require("../industry-paper/paper-state-machine.js");

const NOW = "2026-08-15T08:00:00.000Z";

test("paper state machine keeps a published version visible while a refresh runs", () => {
  const paper = transitionPaperStatus({
    id: "paper_1",
    status: "published",
    finalEntryId: "entry_1",
    failureReason: "",
    data: { draftId: "draft_1" }
  }, "analyzing", {}, { now: () => NOW });

  assert.equal(isPublishedPaper(paper), true);
  assert.equal(paper.status, "published");
  assert.equal(paper.finalEntryId, "entry_1");
  assert.deepEqual(paper.data.generationAttempt, {
    status: "running",
    stage: "analyzing",
    failedStep: "",
    failureReason: "",
    updatedAt: NOW
  });
});

test("paper state machine records refresh failure without regressing published state", () => {
  const paper = transitionPaperStatus({
    id: "paper_1",
    status: "published",
    finalEntryId: "entry_1",
    data: { draftId: "draft_1" }
  }, "failed", {
    finalEntryId: "",
    failureReason: "研究超时",
    failedStep: "paper-analysis"
  }, { now: () => NOW });

  assert.equal(paper.status, "published");
  assert.equal(paper.finalEntryId, "entry_1");
  assert.equal(paper.failureReason, "");
  assert.deepEqual(paper.data.generationAttempt, {
    status: "failed",
    stage: "failed",
    failedStep: "paper-analysis",
    failureReason: "研究超时",
    updatedAt: NOW
  });
});

test("paper state machine still marks an unpublished first attempt as failed", () => {
  const paper = transitionPaperStatus({ id: "paper_2", status: "analyzing" }, "failed", {
    failureReason: "研究超时",
    failedStep: "paper-analysis"
  }, { now: () => NOW });

  assert.equal(paper.status, "failed");
  assert.equal(paper.failureReason, "研究超时");
});
