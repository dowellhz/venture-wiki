"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveProspectusCompletion, validateProspectusAnalysisInput } = require("../frontend/ingest-action-prospectus-analysis.js");

test("prospectus submission accepts a PDF without a manually entered company name", () => {
  assert.equal(validateProspectusAnalysisInput({
    file: { name: "filing.pdf", type: "application/pdf" }
  }).ok, true);
});

test("prospectus completion routes published results to wiki even when a draft id is present", () => {
  const completion = resolveProspectusCompletion({
    status: "published",
    draftId: "draft_1",
    entryId: "entry_1"
  });

  assert.equal(completion.view, "wiki");
  assert.match(completion.message, /已自动发布/u);
});

test("prospectus completion opens review only for blocked or failed publication", () => {
  assert.equal(resolveProspectusCompletion({
    status: "draft",
    draftId: "draft_blocked",
    reviewDisposition: { approvalBlocked: true }
  }).view, "review");
  assert.match(resolveProspectusCompletion({
    status: "draft",
    draftId: "draft_failed",
    autoPublishError: "storage unavailable"
  }).message, /storage unavailable/u);
});
