"use strict";

const { decideClassificationRetry, classificationExecutionWindow } = require("./company-directory-classification-retry-policy.js");
const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature
} = require("../shared/company-investment-category-matcher.js");
const {
  normalizeCompanyDirectoryClassification
} = require("../shared/company-directory-classification.js");
const {
  hasCurrentClassification
} = require("./company-directory-ai-classification-batch-service.js");
const { isSmokeFixtureEntry } = require("../shared/transient-entry-policy.js");

const { COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function createCompanyDirectoryClassificationJobService({
  enqueuePersistedJob,
  enqueueClassificationJob,
  enqueueOwnedRetry,
  readEntry,
  readTaxonomy,
  classifyCompanyDirectory,
  prepareBudget = null,
  persistClassification,
  appendAuditEvent = async () => {},
  maxAttempts = 3,
  retryDelayMs = 5 * 60 * 1000,
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function enqueueForEntry({
    entry = {},
    actor = "公司目录分类自动重试",
    cycleKey = ""
  } = {}) {
    if (!entry.id || entry.type !== "公司") {
      return Result.ok({ status: "skipped", reason: "unsupported_entry" });
    }
    if (isSmokeFixtureEntry(entry)) {
      return Result.ok({ status: "skipped", reason: "transient_entry" });
    }
    if (typeof enqueuePersistedJob !== "function" && typeof enqueueClassificationJob !== "function") {
      return Result.fail("Persisted job queue is unavailable", { status: "queue_unavailable" });
    }
    const sourceSignature = getCompanyDirectoryClassificationSignature(entry);
    const normalizedCycleKey = String(cycleKey || "").trim();
    const jobId = buildCompanyDirectoryClassificationJobId(
      entry.id,
      sourceSignature,
      enqueueClassificationJob ? "" : normalizedCycleKey
    );
    const requested = {
      id: jobId, status: "queued", checkpoint: {},
      type: COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE,
      payload: {
        entryId: entry.id,
        companyName: entry.title || "",
        sourceSignature,
        actor,
        attempt: 1,
        retryLimit: Math.max(1, Math.floor(Number(maxAttempts) || 1)),
        retryDeadline: new Date(Date.parse(now()) + 86400000).toISOString(),
        notBefore: "",
        ...(normalizedCycleKey ? { reconcileCycle: normalizedCycleKey } : {})
      }
    };
    const queued = enqueueClassificationJob
      ? await enqueueClassificationJob(requested, { decideRetry: (parent, at) => decideClassificationRetry(parent, at, { maxAttempts, retryDelayMs, failure: "reconciliation" }) })
      : await enqueuePersistedJob(jobId, requested);
    if (queued?.ok === false) return queued;
    if (queued?.allowed === false) {
      return recoverExhaustedCheckpoint({ queued, entry, actor });
    }
    await audit.record(queued?.duplicate
      ? "company.directory_category_classification.already_queued"
      : "company.directory_category_classification.retry_enqueued", {
      actor,
      entryId: entry.id,
      companyName: entry.title || "",
      jobId,
      duplicate: Boolean(queued?.duplicate)
    }).catch(() => {});
    return Result.ok({ ...queued, jobId: queued?.job?.id || jobId, status: queued?.duplicate ? "already_queued" : (queued?.status || "queued") });
  }

  async function recoverExhaustedCheckpoint({ queued, entry, actor }) {
    const taxonomy = await readTaxonomy?.() || [];
    const classification = readCheckpointClassification(queued?.job);
    const sourceSignature = getCompanyDirectoryClassificationSignature(entry);
    const taxonomySignature = getCompanyDirectoryTaxonomySignature(taxonomy);
    const reusable = classification?.method === "ai"
      && classification.sourceSignature === sourceSignature
      && classification.taxonomySignature === taxonomySignature
      && normalizeCompanyDirectoryClassification(classification, entry, taxonomy)?.categories?.length;
    if (!reusable || typeof persistClassification !== "function") return queued;
    const saved = await saveClassification({
      entry,
      classification,
      taxonomy,
      actor
    }, {});
    if (saved?.ok !== true) {
      return Result.fail(saved?.error || "耗尽分类 checkpoint 恢复失败", {
        code: saved?.code || "CLASSIFICATION_CHECKPOINT_RECOVERY_FAILED",
        entryId: entry.id,
        checkpointRecoveryAttempted: true
      });
    }
    await audit.record("company.directory_category_classification.checkpoint_recovered", {
      actor,
      entryId: entry.id,
      companyName: entry.title || "",
      sourceJobId: queued.job.id || "",
      categories: classification.categories
    }).catch(() => {});
    return Result.ok({
      ...saved,
      status: "checkpoint_recovered",
      entryId: entry.id,
      sourceJobId: queued.job.id || "",
      classificationApplied: true
    });
  }

  async function runJob({ job = {}, context = {} } = {}) {
    context.signal?.throwIfAborted();
    const window = classificationExecutionWindow(job, now());
    if (!window.ok) return window;
    if (!window.allowed) return Result.ok({ status: "retry_exhausted", reason: window.reason, entryId: job.payload?.entryId || "" });
    if (window.remainingMs !== null) {
      const deadlineSignal = AbortSignal.timeout(Math.min(window.remainingMs, 2147483647));
      context = { ...context, signal: context.signal ? AbortSignal.any([context.signal, deadlineSignal]) : deadlineSignal };
    }
    const entryId = String(job.payload?.entryId || "").trim();
    if (!entryId) return Result.fail("公司目录分类任务缺少 entryId");
    const entry = await readEntry?.(entryId);
    if (!entry) return Result.ok({ status: "skipped", reason: "entry_not_found", entryId });
    if (isSmokeFixtureEntry(entry)) {
      return Result.ok({ status: "skipped", reason: "transient_entry", entryId });
    }
    const taxonomy = await readTaxonomy?.() || [];
    if (hasCurrentClassification(entry, taxonomy)) {
      return Result.ok({ status: "skipped", reason: "classification_current", entryId });
    }
    const sourceSignature = getCompanyDirectoryClassificationSignature(entry);
    if (job.payload?.sourceSignature && job.payload.sourceSignature !== sourceSignature) {
      if (context.executionLease) return enqueueRetry(job, entry, context, "source_changed");
      return enqueueForEntry({
        entry,
        actor: job.payload?.actor || "公司目录分类自动重试",
        cycleKey: job.payload?.reconcileCycle || ""
      });
    }
    if (prepareBudget) {
      const prepared = await prepareBudget(job, context);
      if (!prepared?.ok) return prepared || Result.fail("分类预算准备未确认");
      context = prepared.context;
    }
    context.signal?.throwIfAborted();
    const beforeModel = classificationExecutionWindow(job, now());
    if (!beforeModel.ok) return beforeModel;
    if (!beforeModel.allowed) return Result.ok({ status: "retry_exhausted", reason: beforeModel.reason, entryId });
    const classification = await classifyCompanyDirectory?.(entry, taxonomy, {
      ...context,
      actor: job.payload?.actor || "公司目录分类自动重试"
    });
    if (classification?.categories?.length) {
      context.signal?.throwIfAborted();
      const beforeSave = classificationExecutionWindow(job, now());
      if (!beforeSave.ok) return beforeSave;
      if (!beforeSave.allowed) return Result.ok({ status: "retry_exhausted", reason: beforeSave.reason, entryId });
      const saved = await saveClassification({
        entry,
        classification,
        taxonomy,
        executionLease: context.executionLease,
        actor: job.payload?.actor || "公司目录分类自动重试"
      }, context);
      if (saved.ok === false && context.executionLease
        && ["CLASSIFICATION_TAXONOMY_CONFLICT", "ENTRY_REVISION_CONFLICT", "CLASSIFICATION_VERSION_SAVE_FAILED", "CLASSIFICATION_WRITE_FAILED", "CLASSIFICATION_WRITE_UNCERTAIN"].includes(saved.code)) {
        return enqueueRetry(job, entry, context, saved.code);
      }
      return saved;
    }
    return enqueueRetry(job, entry, context, "classification_unavailable");
  }

  async function saveClassification(payload, context) {
    if (typeof persistClassification !== "function") return Result.fail("公司目录分类持久化服务不可用");
    try {
      return await persistClassification(payload) || Result.fail("分类写入未确认", { code: "CLASSIFICATION_WRITE_UNCERTAIN" });
    } catch (error) {
      context.signal?.throwIfAborted();
      if (error?.name === "AbortError" || error?.name === "TimeoutError") throw error;
      return Result.fail(error, { code: !error?.code || ["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "08006", "57P01", "57P02", "57P03", "40001", "40P01"].includes(error.code)
        ? "CLASSIFICATION_WRITE_UNCERTAIN" : error.code, persistenceUncertain: true });
    }
  }

  async function enqueueRetry(job, entry, context = {}, failure = "") {
    context.signal?.throwIfAborted();
    if (context.executionLease) {
      if (typeof enqueueOwnedRetry !== "function") return Result.fail("分类租约重试服务不可用", { code: "CLASSIFICATION_RETRY_UNAVAILABLE" });
      const queued = await enqueueOwnedRetry(context.executionLease, {
        decideRetry: (parent, at) => decideClassificationRetry({ ...parent, payload: { ...parent.payload,
          sourceSignature: getCompanyDirectoryClassificationSignature(entry) } }, at, { maxAttempts, retryDelayMs, failure })
      });
      if (!queued?.ok) return queued || Result.fail("分类接续入队未确认");
      if (!queued.allowed) return Result.ok({ status: "retry_exhausted", entryId: entry.id, reason: queued.reason });
      return Result.ok({ status: queued.duplicate ? "already_queued" : "retry_enqueued", entryId: entry.id,
        retryJobId: queued.job.id, attempt: queued.job.payload.attempt, notBefore: queued.job.payload.notBefore,
        classificationApplied: false, failure });
    }
    const attempt = Math.max(1, Number(job.payload?.attempt || 1));
    if (attempt >= Math.max(1, Number(maxAttempts) || 1)) {
      await audit.record("company.directory_category_classification.retry_exhausted", {
        actor: job.payload?.actor || "公司目录分类自动重试",
        entryId: entry.id,
        companyName: entry.title || "",
        jobId: job.id || "",
        attempt
      }).catch(() => {});
      return Result.ok({ status: "retry_exhausted", entryId: entry.id, attempt });
    }
    if (typeof enqueuePersistedJob !== "function") {
      return Result.fail("Persisted job queue is unavailable for classification retry");
    }
    const nextAttempt = attempt + 1;
    const notBefore = new Date(Date.parse(now()) + Math.max(0, Number(retryDelayMs) || 0)).toISOString();
    const retryJobId = buildCompanyDirectoryClassificationRetryJobId(job.id, nextAttempt);
    const queued = await enqueuePersistedJob(retryJobId, {
      type: COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE,
      payload: {
        ...(job.payload || {}),
        sourceSignature: getCompanyDirectoryClassificationSignature(entry),
        attempt: nextAttempt,
        notBefore
      }
    });
    if (queued?.ok === false) return Result.fail(queued.error || "公司目录分类重试入队失败");
    if (queued?.duplicate) {
      await audit.record("company.directory_category_classification.already_queued", {
        actor: job.payload?.actor || "公司目录分类自动重试",
        entryId: entry.id,
        jobId: retryJobId,
        attempt: nextAttempt
      }).catch(() => {});
    }
    return Result.ok({
      status: queued?.duplicate ? "already_queued" : "retry_enqueued",
      entryId: entry.id,
      retryJobId,
      attempt: nextAttempt,
      notBefore
    });
  }

  return { enqueueForEntry, runJob };
}

function buildCompanyDirectoryClassificationJobId(entryId = "", sourceSignature = "", cycleKey = "") {
  const parts = [entryId, sourceSignature];
  if (String(cycleKey || "").trim()) parts.push(String(cycleKey).trim());
  return `job_company_directory_classification_${digest(parts.join("|"))}`;
}

function buildCompanyDirectoryClassificationRetryJobId(jobId = "", attempt = 1) {
  return `job_company_directory_classification_retry_${digest([jobId, attempt].join("|"))}`;
}

function isCompanyDirectoryClassificationJob(job = {}) {
  return String(job.type || "") === COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE;
}

function isCompanyDirectoryClassificationJobDeferred(job = {}, nowMs = Date.now()) {
  if (!isCompanyDirectoryClassificationJob(job)) return false;
  const notBefore = Date.parse(job.payload?.notBefore || "");
  return Number.isFinite(notBefore) && notBefore > nowMs;
}

function digest(value) {
  return createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

function readCheckpointClassification(job = {}) {
  return job.checkpoint?.companyDirectoryClassification
    ?.artifactsByStage?.classified?.classification || null;
}

module.exports = {
  COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE,
  buildCompanyDirectoryClassificationJobId,
  buildCompanyDirectoryClassificationRetryJobId,
  createCompanyDirectoryClassificationJobService,
  isCompanyDirectoryClassificationJob,
  isCompanyDirectoryClassificationJobDeferred,
  readCheckpointClassification
};
