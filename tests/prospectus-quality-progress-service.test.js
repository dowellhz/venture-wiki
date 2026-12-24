"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { reportProspectusQualityProgress } = require("../industry-prospectus/prospectus-quality-progress-service.js");

test("quality progress exposes blocked-draft state for monitoring", () => {
  const events = [];
  reportProspectusQualityProgress({
    jobContext: { reportProgress: (event) => events.push(event) }
  }, {
    ok: false,
    reason: "缺少核心矛盾",
    warnings: [],
    factAudit: null
  }, {
    phase: "draft_blocked",
    final: true,
    reviewDisposition: { status: "approval_blocked", draftable: true, approvalBlocked: true }
  });

  assert.equal(events.length, 1);
  assert.equal(events[0].status, "warning");
  assert.match(events[0].message, /保留为发布阻断草稿/u);
  assert.equal(events[0].monitor.reviewStatus, "approval_blocked");
  assert.equal(events[0].monitor.approvalBlocked, true);
});
