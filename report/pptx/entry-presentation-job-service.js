"use strict";

const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { hasPresentationContent } = require("./entry-presentation-service.js");
const {
  createQueuedEntryPresentationArtifact,
  transitionEntryPresentationArtifact
} = require("./entry-presentation-artifact-state-machine.js");
const { describeEntryPresentation } = require("./entry-presentation-revision.js");

function createEntryPresentationJobService({
  repository,
  artifactStore,
  readEntryPresentationBundle,
  enqueuePersistedJob,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  createJobAttemptId = defaultJobAttemptId
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function ensurePresentation(entryId, { reason = "requested", actor = "PPT 生成服务", force = false } = {}) {
    const bundleResult = await readBundle(entryId);
    if (!bundleResult.ok) return bundleResult;
    const { entry } = bundleResult;
    const identity = describeEntryPresentation(entry);
    await repository.markEntryPresentationsStale(entry.id, {
      exceptContentRevision: identity.contentRevision,
      exceptDesignVersion: identity.designVersion,
      staleAt: timestamp()
    });
    const existing = await repository.readEntryPresentation(identity);
    if (existing?.status === "ready" && !force) return Result.ok({ artifact: existing, accepted: false, ready: true });
    if (["queued", "running"].includes(existing?.status)) {
      return Result.ok({ artifact: existing, accepted: true, duplicate: true, jobId: existing.jobId });
    }
    const queuedAt = timestamp();
    const jobId = existing
      ? createJobAttemptId(identity.jobId, queuedAt)
      : identity.jobId;
    const artifact = createQueuedEntryPresentationArtifact({
      ...(existing || {}),
      id: existing?.id || identity.artifactId,
      entryId: entry.id,
      contentRevision: identity.contentRevision,
      designVersion: identity.designVersion,
      jobId,
      warnings: []
    }, { now });
    const saved = await repository.upsertEntryPresentation(artifact);
    const queued = await enqueuePersistedJob(jobId, {
      type: identity.jobType,
      payload: {
        artifactId: saved.id,
        entryId: entry.id,
        contentRevision: identity.contentRevision,
        designVersion: identity.designVersion,
        reason,
        force: Boolean(force)
      }
    });
    if (queued?.ok === false) {
      const failed = transitionEntryPresentationArtifact(saved, "failed", {
        error: queued.error || "PPT 任务入队失败"
      }, { now });
      await repository.upsertEntryPresentation(failed);
      return Result.fail(failed.error, { status: 503 });
    }
    await audit.record("entry.presentation.queued", {
      actor, entryId: entry.id, jobId, reason, force: Boolean(force),
      contentRevision: identity.contentRevision, designVersion: identity.designVersion
    });
    return Result.ok({ artifact: saved, accepted: true, jobId, forced: Boolean(force) });
  }

  async function readPresentationStatus(entryId) {
    const current = await readCurrentArtifact(entryId);
    if (!current.ok) return current;
    const { artifact } = current;
    const diagnostic = artifact?.planPath && typeof artifactStore.readPlan === "function"
      ? await artifactStore.readPlan(artifact.planPath)
      : null;
    return Result.ok({
      artifact: toPublicArtifact(artifact),
      current: Boolean(artifact && artifact.status !== "stale"),
      status: artifact?.status || "missing",
      jobId: artifact?.jobId || "",
      quality: toPublicQuality(diagnostic?.presentationQuality),
      qualityRepair: diagnostic?.presentationQualityRepair || null
    });
  }

  async function readPresentationDownload(entryId) {
    const current = await readCurrentArtifact(entryId);
    if (!current.ok) return current;
    const { artifact } = current;
    if (artifact?.status !== "ready") {
      const retained = await readRetainedPresentation(artifact);
      if (retained) return Result.ok({ artifact, buffer: retained, fallback: true });
      return Result.fail("PPT 尚未生成完成", {
        status: 202,
        presentationStatus: artifact?.status || "missing",
        jobId: artifact?.jobId || ""
      });
    }
    const buffer = await artifactStore.readPptx(artifact.pptxPath);
    if (!buffer?.length) {
      const failed = transitionEntryPresentationArtifact(artifact, "stale", {
        error: "PPT 产物文件不存在"
      }, { now });
      await repository.upsertEntryPresentation(failed);
      return Result.fail("PPT 产物文件不存在，已标记为需重建", { status: 410 });
    }
    return Result.ok({ artifact, buffer });
  }

  async function readRetainedPresentation(artifact) {
    if (!artifact?.pptxPath || !["queued", "running", "failed"].includes(artifact.status)) return null;
    try {
      const buffer = await artifactStore.readPptx(artifact.pptxPath);
      return buffer?.length ? buffer : null;
    } catch {
      return null;
    }
  }

  async function readCurrentArtifact(entryId) {
    const bundleResult = await readBundle(entryId, { requireContent: false });
    if (!bundleResult.ok) return bundleResult;
    const identity = describeEntryPresentation(bundleResult.entry);
    return Result.ok({ artifact: await repository.readEntryPresentation(identity), identity });
  }

  async function invalidateEntry(entryId, reason = "entry_changed") {
    const result = await repository.markEntryPresentationsStale(String(entryId || ""), { staleAt: timestamp() });
    await audit.record("entry.presentation.invalidated", {
      actor: "PPT 生成服务", entryId, reason, changed: result.changed || 0
    });
    return result;
  }

  async function readBundle(entryId, { requireContent = true } = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required", { status: 400 });
    if (typeof readEntryPresentationBundle !== "function") return Result.fail("PPT 条目读取服务不可用", { status: 503 });
    const bundle = await readEntryPresentationBundle(id);
    const entry = bundle?.entry;
    if (!entry) return Result.fail("条目不存在", { status: 404 });
    if (requireContent && !hasPresentationContent(entry)) return Result.fail("条目正文为空，无法生成 PPT", { status: 422 });
    return Result.ok({ bundle, entry });
  }

  function timestamp() {
    const value = now();
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
  }

  return {
    ensurePresentation,
    invalidateEntry,
    readPresentationDownload,
    readPresentationStatus
  };
}

function defaultJobAttemptId(baseJobId, queuedAt) {
  const suffix = String(queuedAt || "").replace(/\D/g, "");
  return `${baseJobId}_${suffix || Date.now()}`;
}

function toPublicArtifact(artifact) {
  if (!artifact) return null;
  return {
    id: artifact.id,
    status: artifact.status,
    jobId: artifact.jobId || "",
    contentRevision: artifact.contentRevision || "",
    designVersion: artifact.designVersion || "",
    planningMode: artifact.planningMode || "",
    renderer: artifact.renderer || "",
    slideCount: Number(artifact.slideCount || 0),
    byteSize: Number(artifact.byteSize || 0),
    warnings: Array.isArray(artifact.warnings) ? artifact.warnings : [],
    error: artifact.error || "",
    updatedAt: artifact.updatedAt || "",
    readyAt: artifact.readyAt || ""
  };
}

function toPublicQuality(report) {
  if (!report || typeof report !== "object") return null;
  return {
    version: Number(report.version || 1),
    phase: report.phase || "",
    ok: Boolean(report.ok),
    status: report.status || (report.ok ? "passed" : "failed"),
    issues: Array.isArray(report.issues) ? report.issues : [],
    blockingIssues: Array.isArray(report.blockingIssues) ? report.blockingIssues : [],
    pageReports: Array.isArray(report.pageReports) ? report.pageReports : [],
    metrics: report.metrics || {}
  };
}

module.exports = { createEntryPresentationJobService, toPublicQuality };
