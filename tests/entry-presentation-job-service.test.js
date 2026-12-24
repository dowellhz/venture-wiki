"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryPresentationJobService } = require("../report/pptx/entry-presentation-job-service.js");

test("presentation API service only persists and enqueues work", async () => {
  let record = null;
  const queued = [];
  const service = createEntryPresentationJobService({
    repository: {
      markEntryPresentationsStale: async () => ({ ok: true, changed: 0 }),
      readEntryPresentation: async () => record,
      upsertEntryPresentation: async (value) => { record = value; return value; }
    },
    artifactStore: { readPptx: async () => Buffer.from("pptx") },
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "brief_1", type: "速递", status: "已发布", renderMode: "markdown",
        title: "AI 投融资周报", companyIntro: "# 正文", contentHash: "hash_1"
      },
      state: { entries: [], sources: [] }
    }),
    enqueuePersistedJob: async (jobId, metadata) => {
      queued.push({ jobId, metadata });
      return { ok: true, queued: true, jobId };
    },
    now: () => "2026-08-02T00:00:00.000Z"
  });

  const result = await service.ensurePresentation("brief_1");

  assert.equal(result.ok, true);
  assert.equal(record.status, "queued");
  assert.equal(queued[0].metadata.type, "entry-presentation-generate");
  assert.equal(queued[0].metadata.payload.contentRevision, "hash_1");
});

test("forced presentation regeneration uses a fresh job attempt and keeps the previous download available", async () => {
  let record = {
    id: "artifact_ready",
    entryId: "brief_1",
    contentRevision: "hash_1",
    designVersion: "vc-engineer-notebook-6",
    status: "ready",
    jobId: "completed_job",
    planningMode: "structured-ai",
    planPath: "objects/presentations/a/plan.json",
    pptxPath: "objects/presentations/a/presentation.pptx",
    slideCount: 13,
    byteSize: 4000
  };
  const queued = [];
  const service = createEntryPresentationJobService({
    repository: {
      markEntryPresentationsStale: async () => ({ ok: true, changed: 0 }),
      readEntryPresentation: async () => record,
      upsertEntryPresentation: async (value) => { record = value; return value; }
    },
    artifactStore: { readPptx: async () => Buffer.from("previous-pptx") },
    readEntryPresentationBundle: async () => ({
      entry: {
        id: "brief_1", type: "速递", status: "已发布", renderMode: "markdown",
        title: "医疗行业周报", companyIntro: "# 正文", contentHash: "hash_1"
      }
    }),
    enqueuePersistedJob: async (jobId, metadata) => {
      queued.push({ jobId, metadata });
      return { ok: true, queued: true, jobId };
    },
    createJobAttemptId: () => "fresh_attempt_job",
    now: () => "2026-08-04T00:00:00.000Z"
  });

  const result = await service.ensurePresentation("brief_1", { force: true });
  const download = await service.readPresentationDownload("brief_1");

  assert.equal(result.ok, true);
  assert.equal(result.forced, true);
  assert.equal(result.jobId, "fresh_attempt_job");
  assert.equal(record.status, "queued");
  assert.equal(record.pptxPath, "objects/presentations/a/presentation.pptx");
  assert.equal(queued[0].metadata.payload.force, true);
  assert.equal(download.ok, true);
  assert.equal(download.fallback, true);
  assert.equal(download.buffer.toString(), "previous-pptx");
});

test("presentation download returns only ready persisted artifact", async () => {
  const service = createEntryPresentationJobService({
    repository: {
      readEntryPresentation: async () => ({ status: "ready", pptxPath: "objects/presentations/a/presentation.pptx" }),
      upsertEntryPresentation: async (value) => value
    },
    artifactStore: { readPptx: async () => Buffer.from("pptx") },
    readEntryPresentationBundle: async () => ({
      entry: { id: "brief_1", type: "速递", renderMode: "markdown", companyIntro: "body", contentHash: "hash_1" }
    }),
    enqueuePersistedJob: async () => ({ ok: true })
  });

  const result = await service.readPresentationDownload("brief_1");
  assert.equal(result.ok, true);
  assert.equal(result.buffer.toString(), "pptx");
});

test("presentation status exposes retained failed-page diagnostics without the full plan", async () => {
  const quality = {
    version: 2,
    phase: "post_render",
    ok: false,
    status: "failed",
    issues: [{ code: "presentation_text_overlap", slideId: "slide-1234567890abcdef" }],
    blockingIssues: [{ code: "presentation_text_overlap", slideId: "slide-1234567890abcdef" }],
    pageReports: [{
      slideIndex: 2,
      slideId: "slide-1234567890abcdef",
      status: "failed",
      issues: [{ code: "presentation_text_overlap" }]
    }],
    metrics: { slideCount: 3 }
  };
  const service = createEntryPresentationJobService({
    repository: {
      readEntryPresentation: async () => ({
        id: "artifact_failed",
        status: "failed",
        planPath: "objects/presentations/artifact_failed/plan.json",
        error: "质量门未通过"
      })
    },
    artifactStore: {
      readPlan: async () => ({
        title: "内部规划不应直接暴露",
        slides: [{ title: "内部页面" }],
        presentationQuality: quality,
        presentationQualityRepair: { attempted: true, scope: "single-slide-layout" }
      })
    },
    readEntryPresentationBundle: async () => ({
      entry: { id: "brief_1", companyIntro: "body", contentHash: "hash_1" }
    }),
    enqueuePersistedJob: async () => ({ ok: true })
  });

  const result = await service.readPresentationStatus("brief_1");

  assert.equal(result.ok, true);
  assert.equal(result.status, "failed");
  assert.equal(result.quality.pageReports[0].slideIndex, 2);
  assert.equal(result.quality.blockingIssues[0].code, "presentation_text_overlap");
  assert.equal(result.qualityRepair.scope, "single-slide-layout");
  assert.equal(result.plan, undefined);
});
