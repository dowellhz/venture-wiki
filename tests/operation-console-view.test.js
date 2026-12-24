"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const test = require("node:test");
const assert = require("node:assert/strict");

global.window = global;
const {
  filterOperationRuns,
  renderOperationFilters,
  renderOperationActions,
  renderOperationRun,
  renderOperationWarnings
} = require("../frontend/operation-console-view.js");

test("operation console view renders expandable metrics and progress", () => {
  const html = renderOperationRun({
    source: "content_relation",
    title: "权威关系投影 · entry_1",
    state: "failed",
    outcome: "retry_scheduled",
    message: "投影失败，等待自动重试",
    metrics: { attempts: 2 },
    events: [{ at: "2026-07-31T10:00:00.000Z", message: "临时数据库错误" }],
    actions: [{
      type: "open_entry",
      targetId: "entry_1",
      targetTitle: "示例条目",
      label: "查看关联条目"
    }]
  }, String, String);

  assert.match(html, /内容关系/);
  assert.match(html, /等待重试/);
  assert.match(html, /执行次数/);
  assert.match(html, /临时数据库错误/);
  assert.match(html, /data-operation-detail=/);
  assert.match(html, /data-entry="entry_1"/);
  assert.match(html, /data-entry-title="示例条目"/);
});

test("operation console renders only supported navigation actions", () => {
  const html = renderOperationActions([{
    type: "open_draft",
    targetId: "draft_1",
    label: "查看保留草稿"
  }, {
    type: "open_view",
    targetId: "radar",
    label: "查看融资雷达"
  }, {
    type: "open_view",
    targetId: "us-radar",
    label: "查看海外融资雷达"
  }, {
    type: "open_view",
    targetId: "ingest",
    label: "查看批量入库"
  }, {
    type: "external_url",
    targetId: "https://example.com",
    label: "不支持"
  }, {
    type: "open_view",
    targetId: "javascript:alert(1)",
    label: "未知视图"
  }], String);

  assert.match(html, /data-operation-draft="draft_1"/);
  assert.match(html, /data-view="radar"/);
  assert.match(html, /data-view="us-radar"/);
  assert.match(html, /data-view="ingest"/);
  assertTextFragment(html, "https://example.com", false);
  assert.doesNotMatch(html, /javascript/);
});

test("operation console renders cancellable jobs with command feedback", () => {
  const html = renderOperationActions([{
    id: "cancel_job:job_1",
    type: "cancel_job",
    targetId: "job_1",
    label: "终止任务"
  }], String, {
    actionId: "cancel_job:job_1",
    status: "success",
    message: "终止请求已发送"
  });

  assert.match(html, /data-operation-cancel="job_1"/);
  assert.match(html, /disabled/);
  assert.match(html, /已请求终止/);
  assert.match(html, /终止请求已发送/);
});

test("operation console explains persisted execution ownership", () => {
  const html = renderOperationRun({
    id: "job:job_detached",
    source: "job",
    title: "恢复中任务",
    state: "running",
    metrics: {
      cancelable: false,
      executionControl: "external_or_recovery"
    }
  }, String, String);

  assert.match(html, /可在此终止/);
  assert.match(html, />否</);
  assert.match(html, /执行控制权/);
  assert.match(html, /其他 Worker 或恢复流程/);
  assert.doesNotMatch(html, /data-operation-cancel/);
});

test("operation console view keeps unavailable sources observable", () => {
  const html = renderOperationWarnings([
    { source: "wiki_lint", error: "读取超时" }
  ], String);

  assert.match(html, /数据源提示/);
  assert.match(html, /Wiki Lint：读取超时/);
});

test("operation console labels retained drafts instead of completed", () => {
  const html = renderOperationRun({
    id: "job:job_draft",
    source: "job",
    title: "融资雷达入库 · 商汤医疗",
    state: "completed",
    outcome: "draft_blocked",
    message: "草稿已保留，发布被质量门阻断"
  }, String, String);

  assert.match(html, /草稿已保留/);
  assert.doesNotMatch(html, /operation-status[^>]*>已完成</);
});

test("operation console labels US radar and batch ingestion metrics", () => {
  const usRadarHtml = renderOperationRun({
    id: "us_company_radar:run_1",
    source: "us_company_radar",
    state: "completed",
    metrics: { enriched: 3, autoPublished: 2 }
  }, String, String);
  const batchHtml = renderOperationRun({
    id: "batch_ingest:batch_1",
    source: "batch_ingest",
    state: "completed",
    outcome: "completed_with_errors",
    metrics: { batchSucceeded: 4, batchFailed: 1, batchDiscarded: 2 }
  }, String, String);

  assert.match(usRadarHtml, /海外融资雷达/);
  assert.match(usRadarHtml, /完成补全/);
  assert.match(usRadarHtml, /自动入库/);
  assert.match(batchHtml, /批量入库/);
  assert.match(batchHtml, /部分失败/);
  assert.match(batchHtml, /处理失败/);
  assert.match(batchHtml, /自动丢弃/);
});

test("operation console filters by source and attention state", () => {
  const runs = [{
    id: "job:1",
    source: "job",
    state: "running"
  }, {
    id: "wiki_lint:1",
    source: "wiki_lint",
    state: "failed",
    outcome: "execution_failed"
  }, {
    id: "batch_ingest:1",
    source: "batch_ingest",
    state: "completed",
    outcome: "completed_with_errors",
    blocking: false
  }];

  assert.deepEqual(filterOperationRuns(runs, {
    source: "wiki_lint",
    state: "attention"
  }).map((run) => run.id), ["wiki_lint:1"]);
  assert.deepEqual(filterOperationRuns(runs, {
    state: "attention"
  }).map((run) => run.id), ["wiki_lint:1", "batch_ingest:1"]);
  assert.match(renderOperationFilters({
    source: "wiki_lint",
    state: "attention"
  }, runs, String), /data-operation-filter-kind="source"/);
});
