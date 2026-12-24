"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  annotateFinancingAutoIngestQueue
} = require("../radar-company/financing-auto-ingest-queue-view.js");
const {
  candidateQueueText,
  renderIngestJobs
} = require("../radar-company/candidate-view.js");

const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");
const formatAuditTime = (value) => value;

test("queue view distinguishes scheduled retries from candidates waiting for an active slot", () => {
  const candidates = annotateFinancingAutoIngestQueue([
    { id: "active", autoIngestStatus: "running", autoIngestJobId: "job_1" },
    {
      id: "scheduled",
      autoIngestStatus: "retrying",
      autoIngestNextRetryAt: "2026-07-31T10:00:00.000Z"
    },
    {
      id: "due",
      autoIngestStatus: "retrying",
      autoIngestNextRetryAt: "2026-07-31T07:00:00.000Z"
    },
    { id: "pending", autoIngestStatus: "" }
  ], {
    config: { autoIngestMaxActiveJobs: 1 },
    ingestJobs: [{ id: "job_1", status: "running" }],
    now: () => new Date("2026-07-31T08:00:00.000Z")
  });

  assert.equal(candidates[0].autoIngestQueue.state, "running");
  assert.equal(candidates[1].autoIngestQueue.state, "scheduled");
  assert.equal(candidates[2].autoIngestQueue.state, "waiting-for-slot");
  assert.equal(candidates[2].autoIngestQueue.position, 1);
  assert.equal(candidates[3].autoIngestQueue.position, 2);
  assert.match(candidateQueueText(candidates[2]), /队列第 1 位/);
  assert.match(candidateQueueText(candidates[2]), /运行 1\/1/);
});

test("queue view marks the first candidate ready when capacity is available", () => {
  const candidates = annotateFinancingAutoIngestQueue([
    { id: "first", autoIngestStatus: "" },
    { id: "blocked", autoIngestStatus: "", autoIngestBlock: { blocked: true } },
    { id: "second", autoIngestStatus: "retrying" }
  ], {
    config: { autoIngestMaxActiveJobs: 1 },
    now: () => new Date("2026-07-31T08:00:00.000Z")
  });

  assert.equal(candidates[0].autoIngestQueue.state, "ready");
  assert.equal(candidates[1].autoIngestQueue, undefined);
  assert.equal(candidates[2].autoIngestQueue.state, "waiting-for-slot");
  assert.equal(candidates[2].autoIngestQueue.position, 2);
});

test("queue view reflects the persisted job state for an admitted candidate", () => {
  const candidates = annotateFinancingAutoIngestQueue([
    { id: "queued", autoIngestStatus: "running", autoIngestJobId: "job_queued" },
    { id: "running", autoIngestStatus: "running", autoIngestJobId: "job_running" }
  ], {
    config: { autoIngestMaxActiveJobs: 2 },
    ingestJobs: [
      { id: "job_queued", status: "queued" },
      { id: "job_running", status: "running", heartbeatAt: "2026-07-31T07:59:59.000Z" }
    ],
    now: () => new Date("2026-07-31T08:00:00.000Z")
  });

  assert.equal(candidates[0].autoIngestQueue.state, "queued");
  assert.equal(candidates[0].autoIngestQueue.reason, "job-queued");
  assert.equal(candidates[1].autoIngestQueue.state, "running");
  assert.equal(candidates[1].autoIngestQueue.reason, "active-job");
});

test("queue view does not count a known stale job as an occupied slot", () => {
  const candidates = annotateFinancingAutoIngestQueue([
    { id: "stale", autoIngestStatus: "running", autoIngestJobId: "job_stale" },
    { id: "next", autoIngestStatus: "" }
  ], {
    config: { autoIngestMaxActiveJobs: 1 },
    ingestJobs: [{
      id: "job_stale",
      status: "running",
      heartbeatAt: "2020-01-01T00:00:00.000Z"
    }],
    now: () => new Date("2026-08-01T00:00:00.000Z")
  });

  assert.equal(candidates[0].autoIngestQueue.activeJobs, 0);
  assert.equal(candidates[1].autoIngestQueue.state, "ready");
});

test("ingest job view only reports a completed job as ingested after automatic publication", () => {
  const html = renderIngestJobs([{
    id: "job_published",
    displayMode: "company-ingest",
    status: "completed",
    payload: { companyName: "已发布公司" },
    result: { ok: true, autoApproved: true, entryId: "entry_1" },
    progress: { message: "AI 更新已生成，正在自动确认并发布。" }
  }], escapeHtml, formatAuditTime);

  assert.match(html, />已入库</);
  assert.match(html, /公司条目已自动发布/);
  assert.doesNotMatch(html, /正在自动确认并发布/);
});

test("ingest job view distinguishes retained drafts and unpublished completions", () => {
  const html = renderIngestJobs([{
    id: "job_draft",
    displayMode: "company-ingest",
    status: "completed",
    payload: { companyName: "草稿公司" },
    result: { ok: true, autoApproved: false, draftId: "draft_1" },
    progress: { message: "AI 更新已生成，正在自动确认并发布。" }
  }, {
    id: "job_unpublished",
    displayMode: "company-ingest",
    status: "completed",
    payload: { companyName: "未发布公司" },
    result: { ok: true, autoApproved: false }
  }], escapeHtml, formatAuditTime);

  assert.match(html, />草稿已保留</);
  assert.match(html, /草稿已生成并保留，尚未发布/);
  assert.match(html, />未发布</);
  assert.match(html, /未生成正式条目/);
  assert.doesNotMatch(html, /radar-candidate-status success">草稿已保留/);
});
