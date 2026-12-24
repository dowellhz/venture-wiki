"use strict";

const { runPublicationSubscribers } = require("./entry-publication-subscriber-delivery.js");
const { Result, resultToError, resultFailureMetadata } = require("../shared/result.js");
const { assertCheckpointPersisted } = require("../shared/pipeline-checkpoint-contract.js");
const { withRetry } = require("../shared/retry.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");

const { ENTRY_PUBLICATION_EFFECTS_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function createEntryPublicationEffectsService({ readEntry, enqueueCeo, enqueueCeoRecovery, enqueueRemediation, eventBus, audit }) {
  async function runPublicationEffects({ job, context = {} }) {
    const payload = job.payload || {};
    if (payload.version !== 1) return Result.fail("Unsupported publication effects version");
    const entry = await readEntry(payload.entryId);
    if (!entry || entry.status !== "已发布") return Result.ok({ status: "skipped", reason: "entry_not_published" });
    const completed = { ...(context.checkpointData?.publicationEffects || {}) };
    const failures = { ...(context.checkpointData?.publicationEffectFailures || {}) };
    const attempts = { ...(context.checkpointData?.publicationEffectAttempts || {}) };
    const effects = [...(payload.effects || []), { kind: "published-event" }];
    for (let index = 0; index < effects.length; index += 1) {
      const effect = effects[index];
      const key = `${index}:${effect.kind}`;
      if (completed[key]) continue;
      if (Object.hasOwn(failures, key)) {
        const failure = failures[key];
        if (failure?.ok !== false || failure.retryable !== false || typeof failure.error !== "string") {
          return Result.fail("Invalid publication effect failure history", { code: "PUBLICATION_EFFECT_HISTORY_INVALID", effect: key, retryable: false });
        }
        return Result.fail(failure.error, { ...failure, effect: key });
      }
      throwIfAborted(context.signal);
      const spent = attempts[key] ?? 0;
      if (!Number.isSafeInteger(spent) || spent < 0) return Result.fail("Invalid publication effect attempt history", {
        code: "PUBLICATION_EFFECT_HISTORY_INVALID", effect: key, retryable: false
      });
      if (effect.kind === "published-event" && context.checkpointData?.publicationSubscribers
        && (!eventBus?.emit || !eventBus?.getSubscribers)) {
        return Result.fail("发布订阅者恢复能力缺失，保留分项记录", { code: "PUBLICATION_SUBSCRIBERS_CHANGED", retryable: false });
      }
      if (effect.kind === "published-event" && eventBus?.emit) {
        const subscribers = eventBus.getSubscribers?.(ENTRY_EVENTS.PUBLISHED);
        if (context.checkpointData?.publicationSubscribers && (!subscribers?.length || !subscribers.every(subscriber => subscriber.id))) {
          return Result.fail("发布订阅者标识缺失，禁止整体重放", { code: "PUBLICATION_SUBSCRIBERS_CHANGED", retryable: false });
        }
        if (subscribers?.length && subscribers.every(subscriber => subscriber.id)) {
          const delivered = await runPublicationSubscribers({ eventBus, subscribers, context, legacyAttempts: spent, saveCheckpoint,
            event: { ...payload.event, entry, entryId: entry.id, publicationId: job.id } });
          if (!delivered.ok) return delivered;
          completed[key] = true;
          await saveCheckpoint(context, { publicationEffects: completed });
          continue;
        }
        if (spent > 0) return uncertainDelivery(key, entry.id);
        attempts[key] = 1;
        await saveCheckpoint(context, { publicationEffectAttempts: attempts,
          publicationEventDelivery: { status: "dispatching", effect: key, publicationId: job.id } });
        throwIfAborted(context.signal);
        try {
          const result = await dispatch(effect, entry, payload, job.id);
          if (result?.ok === false) throw new Error(result.error || "Publication event failed");
        } catch (error) {
          const uncertain = uncertainDelivery(key, entry.id, error.message);
          await saveCheckpoint(context, { publicationEventDelivery: {
            status: "uncertain", effect: key, publicationId: job.id, error: uncertain.error
          } });
          return uncertain;
        }
        completed[key] = true;
        await saveCheckpoint(context, { publicationEffects: completed,
          publicationEventDelivery: { status: "acknowledged", effect: key, publicationId: job.id } });
        continue;
      }
      const remaining = 3 - spent;
      if (remaining <= 0) return Result.fail("Publication effect retry budget exhausted", { status: "retry_exhausted", effect: key });
      const run = withRetry(async () => {
        attempts[key] = Number(attempts[key] || 0) + 1;
        await saveCheckpoint(context, { publicationEffectAttempts: attempts });
        const result = await dispatch(effect, entry, payload, job.id);
        if (result?.ok === false) throw resultToError(result);
        return result;
      }, { maxAttempts: remaining, baseDelayMs: 100, backoff: "exponential", signal: context.signal,
        shouldRetry: error => error.retryable !== false && error.code !== "PUBLICATION_CHECKPOINT_FAILED" });
      try {
        await run();
      } catch (error) {
        if (context.signal?.aborted || error.code === "PUBLICATION_CHECKPOINT_FAILED") throw error;
        if (error.retryable !== false) throw error;
        const failure = Result.fail(error, { ...resultFailureMetadata(error), effect: key, status: "blocked" });
        failures[key] = failure;
        await saveCheckpoint(context, { publicationEffectFailures: failures });
        return failure;
      }
      completed[key] = true;
      await saveCheckpoint(context, { publicationEffects: completed });
    }
    return Result.ok({ entryId: entry.id, effects: Object.keys(completed).length });
  }

  async function dispatch(effect, entry, payload, jobId) {
    const actor = payload.event?.actor || "发布后联动";
    if (effect.kind === "ceo-enrichment") {
      const company = effect.companyId ? await readEntry(effect.companyId) : entry;
      const persons = (await Promise.all((effect.personIds || []).map(readEntry))).filter(Boolean);
      const results = await enqueueCeo({ persons, company, actor });
      const failed = (Array.isArray(results) ? results : [results]).find(result => result?.ok === false);
      return failed || Result.ok();
    }
    if (effect.kind === "ceo-recovery") {
      if (typeof enqueueCeoRecovery !== "function") return Result.fail("CEO 恢复任务队列不可用", {
        code: "CEO_RECOVERY_QUEUE_UNAVAILABLE",
        retryable: true
      });
      return enqueueCeoRecovery({
        entry,
        entryRevision: effect.entryRevision,
        initialFailure: effect.initialFailure,
        publicationJobId: jobId,
        actor
      });
    }
    if (effect.kind === "company-remediation") return enqueueRemediation({ entry, actor, context: { ...effect.context, entryId: entry.id, publicationJobId: jobId } });
    if (effect.kind !== "published-event") return Result.fail(`Unknown publication effect: ${effect.kind}`);
    const event = { ...payload.event, entry, entryId: entry.id, publicationId: jobId };
    if (!eventBus?.emit) return audit.record("draft.approve", { ...payload.event, entryId: entry.id, publicationId: jobId });
    const delivered = await eventBus.emit(ENTRY_EVENTS.PUBLISHED, event);
    if (delivered?.results?.some(result => result.status === "rejected")) return Result.fail("Publication event subscriber failed");
    return Result.ok();
  }

  return { runPublicationEffects };
}

async function saveCheckpoint(context, patch) {
  try {
    if (typeof context.checkpoint !== "function") throw new Error("Publication effects require durable checkpoints");
    assertCheckpointPersisted(await context.checkpoint(structuredClone(patch)));
  } catch (error) {
    throw Object.assign(new Error(error.message || "Publication checkpoint failed", { cause: error }), {
      code: "PUBLICATION_CHECKPOINT_FAILED"
    });
  }
}

function uncertainDelivery(effect, entryId, reason = "Prior dispatch has no durable completion acknowledgement") {
  return Result.fail(`发布事件送达不确定，禁止自动重发：${reason}`, {
    code: "PUBLICATION_EVENT_DELIVERY_UNCERTAIN", status: "delivery_uncertain", effect, entryId, retryable: false
  });
}

module.exports = { ENTRY_PUBLICATION_EFFECTS_JOB_TYPE, createEntryPublicationEffectsService };
