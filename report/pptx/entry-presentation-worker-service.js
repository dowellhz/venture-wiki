"use strict";

const { ENTRY_PRESENTATION_JOB_TYPE, describeEntryPresentation } = require("./entry-presentation-revision.js");
const { transitionEntryPresentationArtifact } = require("./entry-presentation-artifact-state-machine.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");

function createEntryPresentationWorkerService({
  lifecycle,
  persistentJobStore,
  loadRuntime,
  reconcile,
  pollMs = 5000,
  concurrency = 1,
  leaseDurationMs = 15 * 60 * 1000,
  staleRunningMs = 60 * 60 * 1000,
  reconciliationIntervalMs = 10 * 60 * 1000,
  now = () => new Date().toISOString(),
  log = () => {},
  reportError = () => {},
  closeResources = async () => {},
  setTimer = setInterval,
  clearTimer = clearInterval,
  exit = () => {}
} = {}) {
  let audit = null;
  let timer = null;
  let stopping = false;
  let polling = false;
  let runtimePromise = null;
  let lastReconciliationAt = 0;

  async function start() {
    await lifecycle.cleanup({ staleRunningMs }).catch(reportError);
    await runReconciliation(true).catch(reportError);
    await poll();
    timer = setTimer(() => poll().catch(reportError), pollMs);
    timer.unref?.();
    log(`started; interval=${pollMs}ms; concurrency=${concurrency}`);
  }

  async function poll() {
    if (stopping || polling) return;
    polling = true;
    try {
      await runReconciliation(false);
      const jobs = await persistentJobStore.readRunnableJobs({
        types: [ENTRY_PRESENTATION_JOB_TYPE], statuses: ["queued", "running"], limit: 100
      });
      if (!jobs.length || lifecycle.activeCount() >= concurrency) return;
      const resumed = await lifecycle.resume(createRunner, {
        types: [ENTRY_PRESENTATION_JOB_TYPE],
        maxResume: concurrency,
        demoteDeferredRunning: true,
        staleRunningMs,
        leaseDurationMs
      });
      if (resumed.resumed?.length) log(`claimed jobs: ${resumed.resumed.join(", ")}`);
    } catch (error) {
      reportError(error);
    } finally {
      polling = false;
    }
  }

  function createRunner(job = {}) {
    if (job.type !== ENTRY_PRESENTATION_JOB_TYPE || !job.payload?.entryId) return null;
    return async (context) => runJob(job, context);
  }

  async function runJob(job, context) {
    const runtime = await resolveRuntime();
    audit ||= createAuditRecorder(runtime.appendAuditEvent);
    const artifact = await runtime.repository.readEntryPresentation({
      artifactId: job.payload.artifactId,
      entryId: job.payload.entryId,
      contentRevision: job.payload.contentRevision,
      designVersion: job.payload.designVersion
    });
    if (!artifact || artifact.status === "stale") return { ok: true, skipped: true, reason: "artifact_stale_or_missing" };
    const running = transitionEntryPresentationArtifact(artifact, "running", { error: "" }, { now });
    await runtime.repository.upsertEntryPresentation(running);
    context.reportProgress?.({ stage: "planning", message: "正在规划 PPT 内容与版式。" });
    let failureDiagnostic = null;
    try {
      const rendered = await runtime.entryPresentationService.renderEntryPresentation(job.payload.entryId, {
        ...context,
        force: Boolean(job.payload.force)
      });
      if (!rendered.ok) {
        failureDiagnostic = await retainFailureDiagnostic(runtime, artifact.id, rendered, reportError);
        throw new Error(rendered.error || "PPT 生成失败");
      }
      if (shouldRetainPreviousPresentation(artifact, rendered)) {
        const retained = transitionEntryPresentationArtifact(running, "ready", {
          warnings: [
            ...(Array.isArray(artifact.warnings) ? artifact.warnings : []),
            {
              code: "presentation_regeneration_fallback_rejected",
              planningMode: rendered.planningMode || "",
              message: "重新生成未获得结构化 AI 规划，已保留上一版 PPT。"
            }
          ],
          error: ""
        }, { now });
        await runtime.repository.upsertEntryPresentation(retained);
        await audit.record("entry.presentation.regeneration_retained", {
          actor: "PPT worker", entryId: retained.entryId, artifactId: retained.id,
          rejectedPlanningMode: rendered.planningMode || "",
          retainedPlanningMode: retained.planningMode || "",
          retainedSlideCount: retained.slideCount || 0
        });
        return {
          ok: true,
          entryId: retained.entryId,
          artifactId: retained.id,
          retainedPrevious: true,
          planningMode: retained.planningMode || ""
        };
      }
      context.reportProgress?.({ stage: "persisting", message: "正在持久化 PPT 规划与文件。" });
      const stored = await runtime.artifactStore.writeArtifact({
        artifactId: artifact.id,
        plan: persistedPresentationPlan(rendered),
        buffer: rendered.buffer
      });
      const currentBundle = await runtime.readEntryPresentationBundle(job.payload.entryId);
      const currentIdentity = currentBundle?.entry ? describeEntryPresentation(currentBundle.entry) : null;
      if (!currentIdentity || currentIdentity.contentRevision !== artifact.contentRevision
        || currentIdentity.designVersion !== artifact.designVersion) {
        const stale = transitionEntryPresentationArtifact(running, "stale", {
          ...stored, error: "生成期间内容或设计版本发生变化"
        }, { now });
        await runtime.repository.upsertEntryPresentation(stale);
        if (currentIdentity) await runtime.jobService.ensurePresentation(job.payload.entryId, { reason: "revision_changed_during_render" });
        return { ok: true, stale: true };
      }
      const ready = transitionEntryPresentationArtifact(running, "ready", {
        ...stored,
        planningMode: rendered.planningMode || "",
        renderer: rendered.renderer || "pptxgenjs",
        slideCount: rendered.inspection?.slideCount || rendered.plan?.slides?.length || 0,
        warnings: presentationWarnings(rendered),
        error: ""
      }, { now });
      await runtime.repository.upsertEntryPresentation(ready);
      await audit.record("entry.presentation.ready", {
        actor: "PPT worker", entryId: ready.entryId, artifactId: ready.id,
        renderer: ready.renderer, slideCount: ready.slideCount, byteSize: ready.byteSize,
        quality: qualitySummary(rendered.qualityReport, rendered.qualityRepair)
      });
      return {
        ok: true,
        entryId: ready.entryId,
        artifactId: ready.id,
        renderer: ready.renderer,
        quality: qualitySummary(rendered.qualityReport, rendered.qualityRepair)
      };
    } catch (error) {
      if (hasReadyPresentation(artifact)) {
        const retained = transitionEntryPresentationArtifact(running, "ready", {
          warnings: [
            ...(Array.isArray(artifact.warnings) ? artifact.warnings : []),
            {
              code: "presentation_regeneration_failed_retained",
              message: `重新生成失败，已保留上一版 PPT：${String(error?.message || error || "未知错误")}`
            }
          ],
          error: ""
        }, { now });
        await runtime.repository.upsertEntryPresentation(retained);
        await audit.record("entry.presentation.regeneration_retained", {
          actor: "PPT worker", entryId: retained.entryId, artifactId: retained.id,
          rejectedPlanningMode: "generation-failed",
          retainedPlanningMode: retained.planningMode || "",
          retainedSlideCount: retained.slideCount || 0
        });
        return {
          ok: true,
          entryId: retained.entryId,
          artifactId: retained.id,
          retainedPrevious: true,
          planningMode: retained.planningMode || ""
        };
      }
      const failed = transitionEntryPresentationArtifact(running, "failed", {
        ...(failureDiagnostic?.stored || {}),
        warnings: failureDiagnostic?.warnings || [],
        error: String(error?.message || error || "PPT 生成失败")
      }, { now });
      await runtime.repository.upsertEntryPresentation(failed);
      await audit.record("entry.presentation.failed", {
        actor: "PPT worker", entryId: failed.entryId, artifactId: failed.id, error: failed.error,
        quality: failureDiagnostic?.quality || null
      });
      throw error;
    }
  }

  async function runReconciliation(force) {
    const nowMs = Date.parse(now()) || Date.now();
    if (!force && lastReconciliationAt && nowMs - lastReconciliationAt < reconciliationIntervalMs) return;
    lastReconciliationAt = nowMs;
    await reconcile?.();
  }

  function resolveRuntime() {
    if (!runtimePromise) runtimePromise = Promise.resolve().then(loadRuntime).catch((error) => {
      runtimePromise = null;
      throw error;
    });
    return runtimePromise;
  }

  async function shutdown(reason = "shutdown", { exitCode = 0 } = {}) {
    if (stopping) return;
    stopping = true;
    if (timer) clearTimer(timer);
    await lifecycle.markForResume(reason).catch(reportError);
    await closeResources().catch(reportError);
    exit(exitCode);
  }

  return {
    createRunner,
    poll,
    reconcileIfDue: () => runReconciliation(false),
    shutdown,
    start
  };
}

function shouldRetainPreviousPresentation(artifact = {}, rendered = {}) {
  const fallback = /fallback/i.test(String(rendered.planningMode || ""));
  return fallback && hasReadyPresentation(artifact);
}

function hasReadyPresentation(artifact = {}) {
  return Boolean(artifact.pptxPath && artifact.planPath && Number(artifact.slideCount) > 0);
}

async function retainFailureDiagnostic(runtime, artifactId, rendered, reportError) {
  const quality = qualitySummary(rendered.qualityReport, rendered.qualityRepair);
  const diagnostic = {
    warnings: presentationWarnings(rendered),
    quality,
    stored: {}
  };
  if (!rendered.plan || typeof runtime.artifactStore.writePlan !== "function") return diagnostic;
  try {
    diagnostic.stored = await runtime.artifactStore.writePlan({
      artifactId,
      plan: persistedPresentationPlan(rendered)
    });
  } catch (error) {
    reportError(error);
  }
  return diagnostic;
}

function persistedPresentationPlan(rendered = {}) {
  return {
    ...(rendered.plan || {}),
    presentationQuality: rendered.qualityReport || null,
    presentationQualityRepair: rendered.qualityRepair || null
  };
}

function presentationWarnings(rendered = {}) {
  const quality = qualitySummary(rendered.qualityReport, rendered.qualityRepair);
  return [
    ...(rendered.presentationWarnings || []),
    rendered.warning,
    quality ? { code: "presentation_quality_report", ...quality } : null
  ].filter(Boolean);
}

function qualitySummary(report, repair = null) {
  if (!report) return null;
  return {
    status: report.status || (report.ok ? "passed" : "failed"),
    issueCount: Array.isArray(report.issues) ? report.issues.length : 0,
    blockingIssueCount: Array.isArray(report.blockingIssues) ? report.blockingIssues.length : 0,
    metrics: report.metrics || {},
    repairAttempted: Boolean(repair?.attempted),
    repairReasonCodes: Array.isArray(repair?.reasonCodes) ? repair.reasonCodes : []
  };
}

module.exports = { createEntryPresentationWorkerService };
