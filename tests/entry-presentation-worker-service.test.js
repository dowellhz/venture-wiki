"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const { createEntryPresentationWorkerService } = require("../report/pptx/entry-presentation-worker-service.js");
const { describeEntryPresentation } = require("../report/pptx/entry-presentation-revision.js");

test("presentation worker renders and commits a versioned ready artifact", async () => {
  const entry = {
    id: "brief_1", type: "速递", renderMode: "markdown",
    title: "AI 周报", companyIntro: "# content", contentHash: "hash_1"
  };
  const identity = describeEntryPresentation(entry);
  let record = {
    id: identity.artifactId,
    entryId: entry.id,
    contentRevision: identity.contentRevision,
    designVersion: identity.designVersion,
    status: "queued",
    createdAt: "2026-08-02T00:00:00.000Z"
  };
  const auditEvents = [];
  const writtenPlans = [];
  const progress = [];
  const runtime = {
    repository: {
      readEntryPresentation: async () => record,
      upsertEntryPresentation: async (value) => { record = value; return value; }
    },
    entryPresentationService: {
      renderEntryPresentation: async () => ({
        ok: true,
        buffer: Buffer.from("pptx"),
        plan: { slides: [{ type: "cover" }, { type: "section" }] },
        planningMode: "structured-ai",
        renderer: "pptxgenjs",
        inspection: { slideCount: 2 },
        qualityReport: {
          ok: true,
          status: "warning",
          issues: [{ code: "presentation_slide_title_long", blocking: false }],
          blockingIssues: [],
          metrics: { slideCount: 2, generationDurationMs: 120 }
        },
        qualityRepair: { attempted: true, reasonCodes: ["presentation_layout_capacity_exceeded"] }
      })
    },
    artifactStore: {
      writeArtifact: async ({ plan }) => {
        writtenPlans.push(plan);
        return {
        planPath: "objects/presentations/a/plan.json",
        pptxPath: "objects/presentations/a/presentation.pptx",
        fileSha256: "sha",
        byteSize: 4
        };
      }
    },
    readEntryPresentationBundle: async () => ({ entry }),
    jobService: { ensurePresentation: async () => ({ ok: true }) },
    appendAuditEvent: async (type, payload) => auditEvents.push({ type, payload })
  };
  const worker = createEntryPresentationWorkerService({
    loadRuntime: async () => runtime,
    now: () => "2026-08-02T00:00:00.000Z"
  });
  const runner = worker.createRunner({
    type: identity.jobType,
    payload: {
      entryId: entry.id,
      contentRevision: identity.contentRevision,
      designVersion: identity.designVersion
    }
  });

  const result = await runner({ reportProgress: (event) => progress.push(event.stage) });

  assert.equal(result.ok, true);
  assert.equal(record.status, "ready");
  assert.equal(record.slideCount, 2);
  assert.equal(record.pptxPath, "objects/presentations/a/presentation.pptx");
  assert.equal(writtenPlans[0].presentationQuality.status, "warning");
  assert.equal(writtenPlans[0].presentationQualityRepair.attempted, true);
  assert.equal(record.warnings.at(-1).code, "presentation_quality_report");
  assert.equal(result.quality.metrics.generationDurationMs, 120);
  assert.deepEqual(progress, ["planning", "persisting"]);
  assert.equal(auditEvents[0].type, "entry.presentation.ready");
});

test("presentation worker retains plan and quality diagnostics when rendering fails", async () => {
  const entry = {
    id: "brief_failed", type: "速递", renderMode: "markdown",
    title: "失败周报", companyIntro: "# content", contentHash: "hash_failed"
  };
  const identity = describeEntryPresentation(entry);
  let record = {
    id: identity.artifactId,
    entryId: entry.id,
    contentRevision: identity.contentRevision,
    designVersion: identity.designVersion,
    status: "queued",
    createdAt: "2026-08-03T00:00:00.000Z"
  };
  let retainedPlan = null;
  const runtime = {
    repository: {
      readEntryPresentation: async () => record,
      upsertEntryPresentation: async (value) => { record = value; return value; }
    },
    entryPresentationService: {
      renderEntryPresentation: async () => Result.fail("质量门未通过", {
        plan: { slides: [{ slideId: "slide-0000000000000001" }] },
        qualityReport: {
          ok: false,
          status: "failed",
          issues: [{ code: "presentation_rendered_content_drift", blocking: true }],
          blockingIssues: [{ code: "presentation_rendered_content_drift", blocking: true }],
          metrics: { slideCount: 1 }
        }
      })
    },
    artifactStore: {
      writePlan: async ({ plan }) => {
        retainedPlan = plan;
        return { planPath: "objects/presentations/failed/plan.json" };
      }
    },
    appendAuditEvent: async () => {}
  };
  const worker = createEntryPresentationWorkerService({
    loadRuntime: async () => runtime,
    now: () => "2026-08-03T00:00:00.000Z"
  });
  const runner = worker.createRunner({
    type: identity.jobType,
    payload: {
      entryId: entry.id,
      contentRevision: identity.contentRevision,
      designVersion: identity.designVersion
    }
  });

  await assert.rejects(() => runner({ reportProgress: () => {} }), /质量门未通过/);

  assert.equal(record.status, "failed");
  assert.equal(record.planPath, "objects/presentations/failed/plan.json");
  assert.equal(retainedPlan.presentationQuality.status, "failed");
  assert.equal(record.warnings.at(-1).blockingIssueCount, 1);
});

test("presentation worker keeps the previous structured deck when regeneration falls back", async () => {
  const entry = {
    id: "brief_retained", type: "速递", renderMode: "markdown",
    title: "医疗行业周报", companyIntro: "# content", contentHash: "hash_retained"
  };
  const identity = describeEntryPresentation(entry);
  let record = {
    id: identity.artifactId,
    entryId: entry.id,
    contentRevision: identity.contentRevision,
    designVersion: identity.designVersion,
    status: "queued",
    planningMode: "structured-ai",
    planPath: "objects/presentations/retained/plan.json",
    pptxPath: "objects/presentations/retained/presentation.pptx",
    slideCount: 13,
    byteSize: 4000,
    warnings: []
  };
  let wroteArtifact = false;
  let renderContext = null;
  const auditEvents = [];
  const runtime = {
    repository: {
      readEntryPresentation: async () => record,
      upsertEntryPresentation: async (value) => { record = value; return value; }
    },
    entryPresentationService: {
      renderEntryPresentation: async (_entryId, context) => {
        renderContext = context;
        return {
        ok: true,
        buffer: Buffer.from("inferior-fallback"),
        plan: { slides: Array.from({ length: 16 }, () => ({ kind: "bullets" })) },
        planningMode: "deterministic-fallback",
        renderer: "pptxgenjs",
        inspection: { slideCount: 16 },
        qualityReport: { ok: true, status: "passed", issues: [], blockingIssues: [], metrics: {} }
        };
      }
    },
    artifactStore: {
      writeArtifact: async () => { wroteArtifact = true; return {}; }
    },
    appendAuditEvent: async (type, payload) => auditEvents.push({ type, payload })
  };
  const worker = createEntryPresentationWorkerService({
    loadRuntime: async () => runtime,
    now: () => "2026-08-04T00:00:00.000Z"
  });
  const runner = worker.createRunner({
    type: identity.jobType,
    payload: {
      entryId: entry.id,
      contentRevision: identity.contentRevision,
      designVersion: identity.designVersion,
      force: true
    }
  });

  const result = await runner({ reportProgress: () => {} });

  assert.equal(result.ok, true);
  assert.equal(result.retainedPrevious, true);
  assert.equal(wroteArtifact, false);
  assert.equal(renderContext.force, true);
  assert.equal(record.status, "ready");
  assert.equal(record.planningMode, "structured-ai");
  assert.equal(record.slideCount, 13);
  assert.equal(record.warnings.at(-1).code, "presentation_regeneration_fallback_rejected");
  assert.equal(auditEvents.at(-1).type, "entry.presentation.regeneration_retained");
});

test("presentation worker keeps the previous deck ready when forced regeneration fails", async () => {
  const entry = {
    id: "brief_failed_regeneration", type: "速递", renderMode: "markdown",
    title: "医疗行业周报", companyIntro: "# content", contentHash: "hash_failed_regeneration"
  };
  const identity = describeEntryPresentation(entry);
  let record = {
    id: identity.artifactId,
    entryId: entry.id,
    contentRevision: identity.contentRevision,
    designVersion: identity.designVersion,
    status: "queued",
    planningMode: "structured-ai",
    planPath: "objects/presentations/retained/plan.json",
    pptxPath: "objects/presentations/retained/presentation.pptx",
    slideCount: 13,
    warnings: []
  };
  const runtime = {
    repository: {
      readEntryPresentation: async () => record,
      upsertEntryPresentation: async (value) => { record = value; return value; }
    },
    entryPresentationService: {
      renderEntryPresentation: async () => Result.fail("AI 规划服务超时")
    },
    artifactStore: {},
    appendAuditEvent: async () => {}
  };
  const worker = createEntryPresentationWorkerService({
    loadRuntime: async () => runtime,
    now: () => "2026-08-04T00:00:00.000Z"
  });
  const runner = worker.createRunner({
    type: identity.jobType,
    payload: {
      entryId: entry.id,
      contentRevision: identity.contentRevision,
      designVersion: identity.designVersion,
      force: true
    }
  });

  const result = await runner({ reportProgress: () => {} });

  assert.equal(result.ok, true);
  assert.equal(result.retainedPrevious, true);
  assert.equal(record.status, "ready");
  assert.equal(record.pptxPath, "objects/presentations/retained/presentation.pptx");
  assert.equal(record.warnings.at(-1).code, "presentation_regeneration_failed_retained");
});
