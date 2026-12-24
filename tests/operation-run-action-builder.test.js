"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildOperationRunActions } = require("../operations/operation-run-action-builder.js");

test("operation actions connect retained content to existing domain surfaces", () => {
  assert.deepEqual(buildOperationRunActions({
    entryId: "entry_1",
    entryTitle: "示例公司",
    draftId: "draft_1",
    outcome: "draft_blocked",
    sourceView: "radar"
  }), [{
    id: "open_entry:entry_1",
    type: "open_entry",
    targetId: "entry_1",
    label: "查看关联条目",
    targetTitle: "示例公司"
  }, {
    id: "open_draft:draft_1",
    type: "open_draft",
    targetId: "draft_1",
    label: "查看保留草稿",
    targetTitle: "示例公司"
  }, {
    id: "open_view:radar",
    type: "open_view",
    targetId: "radar",
    label: "查看融资雷达"
  }]);
});

test("operation actions omit unavailable targets and reject arbitrary views", () => {
  assert.deepEqual(buildOperationRunActions({
    outcome: "draft_blocked",
    sourceView: "javascript:alert(1)"
  }), []);
  assert.deepEqual(buildOperationRunActions({
    sourceView: "admin"
  }), [{
    id: "open_view:admin",
    type: "open_view",
    targetId: "admin",
    label: "查看质量治理"
  }]);
});

test("operation actions expose cancellation only with an explicit active job id", () => {
  assert.deepEqual(buildOperationRunActions({
    cancelJobId: "job_running"
  }), [{
    id: "cancel_job:job_running",
    type: "cancel_job",
    targetId: "job_running",
    label: "终止任务"
  }]);
  assert.deepEqual(buildOperationRunActions({ cancelJobId: "" }), []);
});
