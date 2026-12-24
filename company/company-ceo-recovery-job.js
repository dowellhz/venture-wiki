"use strict";

const { createHash } = require("node:crypto");
const { Result, resultFailureMetadata } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { syncPersonLinksToCompanies } = require("../person/services/company-people-link-service.js");

const { COMPANY_CEO_RECOVERY_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");
const COMPANY_CEO_RECOVERY_VERSION = 1;

function createCompanyCeoRecoveryJobService({
  enqueuePersistedJob,
  prepareBudget,
  readRecoveryState,
  readRecoveryPersons,
  extractCompanyCeoNames,
  ceoIngestService,
  commitRecovery,
  buildCeoEnrichmentJobs = () => ({ jobs: [] }),
  syncPersonLinks = syncPersonLinksToCompanies,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  maxAttempts = 3,
  retryDelayMs = 5 * 60 * 1000
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function enqueueForEntry({
    entry = {},
    entryRevision,
    publicationJobId = "",
    initialFailure = null,
    actor = "CEO 人物恢复"
  } = {}) {
    const revision = normalizeRevision(entryRevision);
    if (!entry.id || entry.type !== "公司" || entry.status !== "已发布" || revision === null) {
      return Result.fail("CEO 恢复任务缺少已发布公司或数据库版本", {
        code: "CEO_RECOVERY_INPUT_INVALID",
        retryable: false
      });
    }
    if (typeof enqueuePersistedJob !== "function") {
      return Result.fail("CEO 恢复任务队列不可用", {
        code: "CEO_RECOVERY_QUEUE_UNAVAILABLE",
        retryable: true
      });
    }
    const jobId = buildCompanyCeoRecoveryJobId(entry.id, revision);
    const job = {
      id: jobId,
      type: COMPANY_CEO_RECOVERY_JOB_TYPE,
      status: "queued",
      checkpoint: {},
      payload: {
        ceoRecoveryVersion: COMPANY_CEO_RECOVERY_VERSION,
        entryId: entry.id,
        entryRevision: revision,
        companyName: entry.title || "",
        publicationJobId: String(publicationJobId || ""),
        actor,
        attempt: 1,
        retryLimit: Math.max(1, Math.floor(Number(maxAttempts) || 1)),
        retryDeadline: new Date(Date.parse(now()) + 24 * 60 * 60 * 1000).toISOString(),
        notBefore: "",
        initialFailure: normalizeFailure(initialFailure)
      }
    };
    const queued = await enqueuePersistedJob(jobId, job);
    if (queued?.ok === false) return queued;
    return Result.ok({
      ...queued,
      jobId: queued?.job?.id || jobId,
      status: queued?.duplicate ? "already_queued" : (queued?.status || "queued")
    });
  }

  async function runJob({ job = {}, context = {} } = {}) {
    const validation = validateJob(job);
    if (!validation.ok) return validation;
    context.signal?.throwIfAborted();
    if (typeof readRecoveryState !== "function" || typeof commitRecovery !== "function") {
      return Result.fail("CEO 恢复持久化服务不可用", {
        code: "CEO_RECOVERY_STORE_UNAVAILABLE",
        retryable: true
      });
    }
    const stateResult = await readRecoveryState({ job, executionLease: context.executionLease });
    if (!stateResult?.ok) return stateResult || Result.fail("CEO 恢复状态读取未确认");
    if (stateResult.receipt) return finishCommittedRecovery({ receipt: stateResult.receipt, job, context, audit });
    const window = recoveryWindow(job, now());
    if (!window.ok) return window;
    if (!window.allowed) return Result.fail("CEO 恢复重试预算已耗尽", {
      code: "CEO_RECOVERY_RETRY_EXHAUSTED",
      retryable: false,
      attempt: window.attempt,
      entryId: job.payload.entryId
    });
    try {
      const result = await runAttempt({ job, context, stateResult });
      if (result?.ok === false && result.retryable !== false
        && result.code !== "JOB_EXECUTION_LEASE_LOST") return enqueueRetry(job, context, result);
      return result;
    } catch (error) {
      context.signal?.throwIfAborted();
      if (error?.retryable === false || error?.code === "JOB_EXECUTION_LEASE_LOST") throw error;
      return enqueueRetry(job, context, error);
    }
  }

  async function runAttempt({ job = {}, context = {}, stateResult = {} } = {}) {
    context.signal?.throwIfAborted();
    const company = stateResult.company;
    if (!company || company.id !== job.payload.entryId || company.type !== "公司" || company.status !== "已发布") {
      return Result.fail("CEO 恢复公司已删除、归档或身份变化", {
        code: "CEO_RECOVERY_INPUT_CHANGED",
        retryable: false
      });
    }
    if (typeof prepareBudget !== "function" || typeof extractCompanyCeoNames !== "function") {
      return Result.fail("CEO 恢复模型服务不可用", {
        code: "CEO_RECOVERY_MODEL_UNAVAILABLE",
        retryable: true
      });
    }
    const prepared = await prepareBudget(job, context);
    if (!prepared?.ok || !prepared.context) {
      return prepared || Result.fail("CEO 恢复预算准备未确认");
    }
    prepared.context.signal?.throwIfAborted();
    let names;
    try {
      names = await extractCompanyCeoNames(company, {
        ...prepared.context,
        actor: job.payload.actor || "CEO 人物恢复",
        entryId: company.id
      });
    } catch (error) {
      await audit.record("person.ceo_recovery.extraction_failed", {
        entryId: company.id,
        jobId: job.id,
        ...resultFailureMetadata(error),
        reason: error?.message || String(error)
      }).catch(() => {});
      throw error;
    }
    prepared.context.signal?.throwIfAborted();
    const personState = typeof readRecoveryPersons === "function"
      ? await readRecoveryPersons({
        job,
        executionLease: prepared.context.executionLease,
        names: Array.isArray(names) ? names : []
      })
      : Result.ok({ persons: stateResult.persons || [] });
    if (!personState?.ok) return personState || Result.fail("CEO 恢复人物快照读取未确认");
    const workingState = {
      entries: [structuredClone(company), ...(personState.persons || []).map(person => structuredClone(person))],
      companyTaxonomy: structuredClone(stateResult.companyTaxonomy || [])
    };
    const targetCompany = workingState.entries[0];
    const generated = ceoIngestService?.upsertCeoPersonsForCompany?.(workingState, targetCompany, {
      ceoNames: Array.isArray(names) ? names : [],
      includeTeam: false
    }) || { persons: [] };
    const persons = Array.isArray(generated.persons) ? generated.persons : [];
    for (const person of persons) syncPersonLinks(workingState, person, { now: now() });
    const enrichmentJobs = buildCeoEnrichmentJobs({
      persons,
      company: targetCompany,
      nowMs: Date.parse(now())
    }).jobs || [];
    prepared.context.signal?.throwIfAborted();
    const committed = await commitRecovery({
      job,
      executionLease: prepared.context.executionLease,
      expectedEntryRevision: job.payload.entryRevision,
      expectedPersons: (personState.persons || []).map(person => ({
        id: person.id,
        revision: normalizeRevision(person.entryRevision)
      })),
      company: targetCompany,
      persons,
      ceoNames: Array.isArray(names) ? names : [],
      enrichmentJobs
    });
    if (!committed?.ok) return committed || Result.fail("CEO 恢复提交未确认");
    return finishCommittedRecovery({ receipt: committed.receipt || committed, job, context: prepared.context, audit });
  }

  async function enqueueRetry(job, context, failure) {
    const window = recoveryWindow(job, now());
    if (!window.ok) return window;
    if (window.attempt >= window.retryLimit || window.remainingMs <= 0) {
      return Result.fail(failure?.error || failure, {
        code: "CEO_RECOVERY_RETRY_EXHAUSTED",
        retryable: false,
        attempt: window.attempt,
        entryId: job.payload.entryId,
        lastFailure: normalizeFailure(failure)
      });
    }
    if (typeof enqueuePersistedJob !== "function") return Result.fail(failure?.error || failure, {
      code: "CEO_RECOVERY_QUEUE_UNAVAILABLE",
      retryable: true
    });
    const current = await readRecoveryState({ job, executionLease: context.executionLease });
    if (!current?.ok) return current || Result.fail("CEO 恢复重试所有权未确认");
    if (current.receipt) return finishCommittedRecovery({ receipt: current.receipt, job, context, audit });
    const nextAttempt = window.attempt + 1;
    const notBeforeMs = Math.min(
      Date.parse(job.payload.retryDeadline),
      Date.parse(now()) + Math.max(0, Number(retryDelayMs) || 0) * (2 ** (nextAttempt - 2))
    );
    const retryJobId = buildCompanyCeoRecoveryRetryJobId(
      job.payload.entryId,
      job.payload.entryRevision,
      nextAttempt
    );
    const retryJob = {
      id: retryJobId,
      type: COMPANY_CEO_RECOVERY_JOB_TYPE,
      status: "queued",
      checkpoint: {},
      payload: {
        ...job.payload,
        attempt: nextAttempt,
        notBefore: new Date(notBeforeMs).toISOString(),
        previousJobId: job.id,
        initialFailure: normalizeFailure(failure)
      }
    };
    const queued = await enqueuePersistedJob(retryJobId, retryJob);
    if (queued?.ok === false) return queued;
    return Result.ok({
      status: queued?.duplicate ? "retry_already_queued" : "retry_enqueued",
      entryId: job.payload.entryId,
      retryJobId,
      attempt: nextAttempt,
      notBefore: retryJob.payload.notBefore,
      lastFailure: normalizeFailure(failure)
    });
  }

  return { enqueueForEntry, runJob };
}

async function finishCommittedRecovery({ receipt = {}, job = {}, context = {}, audit }) {
  context.signal?.throwIfAborted();
  const personIds = Array.from(new Set((receipt.personIds || []).map(String).filter(Boolean)));
  await audit.record("person.ceo_recovery.completed", {
    entryId: job.payload.entryId,
    jobId: job.id,
    personIds,
    enrichmentJobIds: receipt.enrichmentJobIds || [],
    ceoNames: receipt.ceoNames || []
  }).catch(() => {});
  return Result.ok({
    status: "completed",
    entryId: job.payload.entryId,
    personIds,
    enrichmentJobIds: receipt.enrichmentJobIds || [],
    ceoNames: receipt.ceoNames || [],
    recoveredFromReceipt: Boolean(receipt.recoveredFromReceipt)
  });
}

function buildCompanyCeoRecoveryJobId(entryId = "", entryRevision = 0) {
  return `job_company_ceo_recovery_${digest(`${String(entryId).trim()}|${normalizeRevision(entryRevision)}`)}`;
}

function buildCompanyCeoRecoveryRetryJobId(entryId = "", entryRevision = 0, attempt = 2) {
  return `job_company_ceo_recovery_retry_${digest(`${String(entryId).trim()}|${normalizeRevision(entryRevision)}|${Number(attempt)}`)}`;
}

function isCompanyCeoRecoveryJob(job = {}) {
  return String(job.type || "") === COMPANY_CEO_RECOVERY_JOB_TYPE;
}

function isCompanyCeoRecoveryJobDeferred(job = {}, nowMs = Date.now()) {
  if (!isCompanyCeoRecoveryJob(job)) return false;
  const notBefore = Date.parse(job.payload?.notBefore || "");
  return Number.isFinite(notBefore) && notBefore > nowMs;
}

function validateJob(job = {}) {
  if (!isCompanyCeoRecoveryJob(job)) return Result.fail("CEO 恢复任务类型无效", {
    code: "CEO_RECOVERY_JOB_INVALID",
    retryable: false
  });
  if (job.payload?.ceoRecoveryVersion !== COMPANY_CEO_RECOVERY_VERSION
    || !String(job.payload?.entryId || "").trim()
    || normalizeRevision(job.payload?.entryRevision) === null
    || !Number.isSafeInteger(Number(job.payload?.attempt))
    || Number(job.payload.attempt) < 1
    || !Number.isSafeInteger(Number(job.payload?.retryLimit))
    || Number(job.payload.retryLimit) < 1
    || !Number.isFinite(Date.parse(job.payload?.retryDeadline || ""))) {
    return Result.fail("CEO 恢复任务载荷无效", {
      code: "CEO_RECOVERY_JOB_INVALID",
      retryable: false
    });
  }
  return Result.ok();
}

function normalizeRevision(value) {
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : null;
}

function normalizeFailure(value) {
  if (!value) return null;
  return {
    code: String(value.code || "CEO_EXTRACTION_FAILED"),
    error: String(value.error || value.reason || value.message || "CEO 抽取失败"),
    retryable: value.retryable !== false
  };
}

function recoveryWindow(job = {}, nowValue = new Date().toISOString()) {
  const attempt = Number(job.payload?.attempt || 1);
  const retryLimit = Number(job.payload?.retryLimit || 1);
  const nowMs = Date.parse(nowValue);
  const deadline = Date.parse(job.payload?.retryDeadline || "");
  if (!Number.isSafeInteger(attempt) || attempt < 1
    || !Number.isSafeInteger(retryLimit) || retryLimit < 1
    || !Number.isFinite(nowMs) || !Number.isFinite(deadline)) {
    return Result.fail("CEO 恢复重试窗口无效", {
      code: "CEO_RECOVERY_JOB_INVALID",
      retryable: false
    });
  }
  return Result.ok({
    allowed: attempt <= retryLimit && nowMs <= deadline,
    attempt,
    retryLimit,
    remainingMs: Math.max(0, deadline - nowMs)
  });
}

function digest(value) {
  return createHash("sha256").update(String(value || "")).digest("hex").slice(0, 24);
}

module.exports = {
  COMPANY_CEO_RECOVERY_JOB_TYPE,
  COMPANY_CEO_RECOVERY_VERSION,
  buildCompanyCeoRecoveryJobId,
  buildCompanyCeoRecoveryRetryJobId,
  createCompanyCeoRecoveryJobService,
  isCompanyCeoRecoveryJob,
  isCompanyCeoRecoveryJobDeferred
};
