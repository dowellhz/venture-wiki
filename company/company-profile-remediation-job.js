"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildCompanyProfileRemediationPlan
} = require("./company-profile-remediation-planner.js");

const { COMPANY_PROFILE_REMEDIATION_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function createCompanyProfileRemediationJobService({
  enqueuePersistedJob,
  appendAuditEvent = async () => {},
  buildRemediationPlan = buildCompanyProfileRemediationPlan,
  exhaustEntryRemediation = async () => Result.ok({ status: "retry_exhausted" }),
  readEntry = null,
  enabled = false,
  maxDeferredCycles = 3,
  initialDelayMs = 10_000,
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function enqueueForPublishedEntry({
    entry = {},
    actor = "公司画像质量自动修复",
    context = {}
  } = {}) {
    const prepared = prepareRemediationJob({
      entry,
      actor,
      context,
      buildRemediationPlan,
      enabled
    });
    if (!prepared.ok || prepared.status === "skipped") return prepared;
    if (typeof enqueuePersistedJob !== "function") {
      return Result.fail("Persisted job queue is unavailable", {
        entryId: entry.id || "",
        status: "queue_unavailable"
      });
    }
    try {
      const payload = {
        ...prepared.payload,
        notBefore: buildInitialNotBefore({
          explicitNotBefore: context.notBefore,
          initialDelayMs,
          now
        })
      };
      const queued = await enqueuePersistedJob(prepared.jobId, {
        type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
        payload
      });
      if (queued?.ok === false) {
        return Result.fail(queued.error || "Remediation job enqueue failed", {
          entryId: entry.id || "",
          jobId: prepared.jobId,
          status: "enqueue_failed"
        });
      }
      await audit.record("company.profile_v2.remediation_enqueued", {
        actor,
        entryId: entry.id || "",
        jobId: prepared.jobId,
        planId: prepared.payload.remediationPlan.planId,
        duplicate: Boolean(queued?.duplicate)
      }).catch(() => {});
      return Result.ok({
        ...queued,
        entryId: entry.id || "",
        jobId: prepared.jobId,
        status: queued?.status || "queued",
        remediationPlan: prepared.payload.remediationPlan
      });
    } catch (error) {
      await audit.record("company.profile_v2.remediation_enqueue_failed", {
        actor,
        entryId: entry.id || "",
        jobId: prepared.jobId,
        reason: error?.message || String(error)
      }).catch(() => {});
      return Result.fail(error, {
        entryId: entry.id || "",
        jobId: prepared.jobId,
        status: "enqueue_failed"
      });
    }
  }

  async function runJob({ job = {}, remediationService, context = {} } = {}) {
    if (!enabled) {
      return Result.ok({
        jobId: job.id || "",
        entryId: job.payload?.entryId || "",
        status: "skipped",
        reason: "disabled"
      });
    }
    if (!remediationService?.remediateEntry) {
      return Result.fail("Company remediation service is unavailable", {
        jobId: job.id || "",
        status: "failed"
      });
    }
    const payload = job.payload || {};
    const sourceRevisionBarrier = await buildSourceRevisionBarrierResult({
      payload,
      readEntry,
      retryDelayMs: initialDelayMs,
      now
    });
    const result = sourceRevisionBarrier || await remediationService.remediateEntry({
      entryId: payload.entryId,
      actor: payload.actor || "公司画像质量自动修复",
      qualityProfile: payload.qualityProfile || "company_profile_v2",
      remediationPlan: payload.remediationPlan,
      context
    });
    if (!result?.ok || result.status !== "deferred" || !result.nextRetryAt) return result;
    const deferredCycle = Math.max(0, Number(payload.deferredCycle || 0));
    if (deferredCycle >= maxDeferredCycles) {
      const exhausted = await exhaustEntryRemediation({
        entryId: payload.entryId || "",
        deferredCycle,
        nextRetryAt: result.nextRetryAt
      });
      await audit.record("company.profile_v2.remediation_retry_exhausted", {
        actor: payload.actor || "公司画像质量自动修复",
        entryId: payload.entryId || "",
        jobId: job.id || "",
        deferredCycle,
        nextRetryAt: result.nextRetryAt,
        stateUpdated: exhausted?.ok === true
      }).catch(() => {});
      if (exhausted?.ok === false) {
        return Result.fail(exhausted.error || "Remediation exhaustion state update failed", {
          ...result,
          retryExhausted: true,
          stateUpdated: false,
          status: "state_update_failed"
        });
      }
      return Result.ok({
        ...result,
        retryExhausted: true,
        stateUpdated: exhausted?.ok === true
      });
    }
    if (typeof enqueuePersistedJob !== "function") {
      return Result.fail("Persisted job queue is unavailable for deferred remediation", {
        ...result,
        jobId: job.id || "",
        status: "retry_enqueue_failed"
      });
    }
    const nextCycle = deferredCycle + 1;
    const retryJobId = buildRetryJobId(job.id, nextCycle, result.nextRetryAt);
    const queued = await enqueuePersistedJob(retryJobId, {
      type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
      payload: {
        ...payload,
        deferredCycle: nextCycle,
        notBefore: result.nextRetryAt
      }
    });
    if (queued?.ok === false) {
      return Result.fail(queued.error || "Deferred remediation enqueue failed", {
        ...result,
        jobId: job.id || "",
        retryJobId,
        status: "retry_enqueue_failed"
      });
    }
    await audit.record("company.profile_v2.remediation_retry_enqueued", {
      actor: payload.actor || "公司画像质量自动修复",
      entryId: payload.entryId || "",
      jobId: retryJobId,
      deferredCycle: nextCycle,
      notBefore: result.nextRetryAt,
      duplicate: Boolean(queued?.duplicate)
    }).catch(() => {});
    return Result.ok({
      ...result,
      retryJobId,
      deferredCycle: nextCycle
    });
  }

  return { enqueueForPublishedEntry, runJob };
}

async function buildSourceRevisionBarrierResult({
  payload = {},
  readEntry = null,
  retryDelayMs = 0,
  now = () => new Date().toISOString()
} = {}) {
  const expectedSourceRevision = String(payload.sourceRevision || "").trim();
  if (!expectedSourceRevision || typeof readEntry !== "function") return null;
  let entry;
  try {
    entry = await readEntry(payload.entryId);
  } catch (error) {
    return Result.fail(error, {
      entryId: payload.entryId || "",
      status: "source_revision_check_failed"
    });
  }
  if (!entry) {
    return Result.fail("Entry not found while checking source revision", {
      entryId: payload.entryId || "",
      status: "source_revision_check_failed"
    });
  }
  const actualSourceRevision = String(
    entry.companyProfileQuality?.sourceRevision
    || entry.companyProfile?.sourceRevision
    || entry.updatedAt
    || ""
  ).trim();
  if (actualSourceRevision === expectedSourceRevision) return null;
  return Result.ok({
    entryId: payload.entryId || "",
    status: "deferred",
    reason: "source_revision_not_visible",
    expectedSourceRevision,
    actualSourceRevision,
    nextRetryAt: buildInitialNotBefore({ initialDelayMs: retryDelayMs, now })
  });
}

function buildInitialNotBefore({
  explicitNotBefore = "",
  initialDelayMs = 0,
  now = () => new Date().toISOString()
} = {}) {
  const explicit = String(explicitNotBefore || "").trim();
  if (explicit) return explicit;
  const baseMs = Date.parse(now());
  const delayMs = Math.max(0, Number(initialDelayMs) || 0);
  if (!Number.isFinite(baseMs) || !delayMs) return "";
  return new Date(baseMs + delayMs).toISOString();
}

function prepareRemediationJob({
  entry = {},
  actor = "公司画像质量自动修复",
  context = {},
  buildRemediationPlan = buildCompanyProfileRemediationPlan,
  enabled = false
} = {}) {
  if (!enabled) return Result.ok({ status: "skipped", reason: "disabled" });
  if (!entry.id || entry.type !== "公司") {
    return Result.ok({ status: "skipped", reason: "unsupported_entry" });
  }
  if (context.remediationPlan?.planId) {
    return Result.ok({ status: "skipped", reason: "remediation_publish" });
  }
  if (Array.isArray(context.targetFields)
    && context.targetFields.some((field) => String(field || "").trim())) {
    return Result.ok({ status: "skipped", reason: "targeted_publish" });
  }
  const quality = entry.companyProfileQuality || {};
  if (quality.blocking === true) {
    return Result.ok({ status: "skipped", reason: "blocking_quality_issue" });
  }
  const warnings = Array.isArray(quality.warnings) ? quality.warnings : [];
  const intents = (Array.isArray(quality.remediationIntents) ? quality.remediationIntents : [])
    .filter(isActionableRemediationIntent);
  if (!intents.length) {
    return Result.ok({ status: "skipped", reason: "no_actionable_quality_issue" });
  }
  const qualityProfile = quality.profile || context.qualityProfile || "company_profile_v2";
  const remediationPlan = buildRemediationPlan({
    entry,
    qualityProfile,
    context: {
      qualityWarnings: warnings,
      remediationIntents: intents
    }
  });
  const sourceRevision = String(
    quality.sourceRevision
    || entry.companyProfile?.sourceRevision
    || entry.updatedAt
    || ""
  ).trim();
  const jobId = buildRemediationJobId({
    entryId: entry.id,
    planId: remediationPlan.planId,
    sourceRevision
  });
  return Result.ok({
    status: "prepared",
    jobId,
    payload: {
      entryId: entry.id,
      companyName: entry.title || "",
      actor,
      qualityProfile,
      sourceRevision,
      remediationPlan,
      deferredCycle: 0,
      notBefore: ""
    }
  });
}

function isActionableRemediationIntent(intent = {}) {
  return String(intent.code || "") !== "supplement_identity_domain";
}

function buildRemediationJobId({ entryId = "", planId = "", sourceRevision = "" } = {}) {
  return `job_company_remediation_${digest([entryId, planId, sourceRevision].join("|"))}`;
}

function buildRetryJobId(jobId = "", cycle = 1, nextRetryAt = "") {
  return `job_company_remediation_retry_${digest([jobId, cycle, nextRetryAt].join("|"))}`;
}

function isCompanyProfileRemediationJob(job = {}) {
  return String(job.type || "") === COMPANY_PROFILE_REMEDIATION_JOB_TYPE;
}

function isRemediationJobDeferred(job = {}, nowMs = Date.now()) {
  if (!isCompanyProfileRemediationJob(job)) return false;
  const notBeforeMs = Date.parse(job.payload?.notBefore || "");
  return Number.isFinite(notBeforeMs) && notBeforeMs > nowMs;
}

function digest(value) {
  return createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

module.exports = {
  COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
  buildInitialNotBefore,
  buildSourceRevisionBarrierResult,
  buildRemediationJobId,
  buildRetryJobId,
  createCompanyProfileRemediationJobService,
  isCompanyProfileRemediationJob,
  isActionableRemediationIntent,
  isRemediationJobDeferred,
  prepareRemediationJob
};
