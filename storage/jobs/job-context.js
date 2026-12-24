const { stopIfExecutionOwnershipLost } = require("./job-execution-ownership.js");
const { assertCheckpointPersisted } = require("../../shared/pipeline-checkpoint-contract.js");

function createJobContext({
  jobId,
  controller,
  job,
  mergeCheckpoint,
  persistJob,
  retainProgressEvents,
  sanitizeProgressEvent
}) {
  const context = {
    jobId,
    executionLease: job.leaseId ? Object.freeze({ jobId, leaseId: job.leaseId }) : null,
    signal: controller.signal,
    checkpointData: structuredClone(job.checkpoint || null),
    async checkpoint(patch = {}) {
      const requestedPatch = structuredClone(patch);
      const persisted = await persistJob(job, { status: "running", persistenceKind: "checkpoint",
        updateCheckpoint: current => mergeCheckpoint(structuredClone(current), requestedPatch) });
      const ownershipError = stopIfExecutionOwnershipLost(job, persisted);
      if (ownershipError) throw ownershipError;
      assertCheckpointPersisted(persisted);
      const acknowledgment = confirmCheckpointPersistence(persisted, job, controller);
      context.checkpointData = structuredClone(job.checkpoint || null);
      return acknowledgment;
    },
    reportProgress(progress = {}) {
      const event = sanitizeProgressEvent({
        stage: progress.stage || job.progress?.stage || "",
        stageIndex: Number.isFinite(Number(progress.stageIndex)) ? Number(progress.stageIndex) : job.progress?.stageIndex,
        message: progress.message || job.progress?.message || "",
        detail: progress.detail || "",
        entryId: progress.entryId || "",
        entryTitle: progress.entryTitle || "",
        field: progress.field || "",
        fieldKind: progress.fieldKind || "",
        slideId: progress.slideId || "",
        slideIndex: Number.isFinite(Number(progress.slideIndex)) ? Number(progress.slideIndex) : undefined,
        slideCount: Number.isFinite(Number(progress.slideCount)) ? Number(progress.slideCount) : undefined,
        companyResearchGroup: progress.companyResearchGroup || "",
        companyResearchGroupLabel: progress.companyResearchGroupLabel || "",
        companyResearchGroupStatus: progress.companyResearchGroupStatus || "",
        companyResearchGroupSummary: progress.companyResearchGroupSummary || "",
        before: progress.before || "",
        after: progress.after || "",
        status: progress.status || "",
        ...(progress.monitor && typeof progress.monitor === "object" ? { monitor: progress.monitor } : {}),
        updatedAt: new Date().toISOString()
      });
      job.progress = event;
      job.progressEvents = retainProgressEvents([...(job.progressEvents || []), event]);
      persistJob(job, { status: "running", persistenceKind: "progress" })
        .then(persisted => stopIfExecutionOwnershipLost(job, persisted)).catch(() => {});
    }
  };
  return context;
}

function confirmCheckpointPersistence(persisted, job, controller) {
  if (persisted === true) return { ok: true };
  if (persisted && typeof persisted === "object") return { ...persisted, ok: true };
  const error = Object.assign(new Error("Job checkpoint persistence was not confirmed"), {
    code: "JOB_CHECKPOINT_PERSISTENCE_UNCONFIRMED",
    retryable: true
  });
  job.checkpointPersistenceError = error;
  controller.abort(error);
  throw error;
}

module.exports = { createJobContext };
