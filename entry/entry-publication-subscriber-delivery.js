"use strict";

const { Result, resultToError, resultFailureMetadata } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");

async function runPublicationSubscribers({ eventBus, subscribers, event, context, legacyAttempts, saveCheckpoint }) {
  const prior = context.checkpointData?.publicationSubscribers;
  const manifest = subscribers.map(({ id, replaySafe }) => ({ id, replaySafe })).sort((a, b) => a.id.localeCompare(b.id));
  if (prior && (prior.version !== 1 || !prior.deliveries || Array.isArray(prior.deliveries)
    || typeof prior.deliveries !== "object" || JSON.stringify(prior.manifest) !== JSON.stringify(manifest))) {
    return Result.fail("发布订阅者版本已变化，保留分项记录等待兼容恢复", { code: "PUBLICATION_SUBSCRIBERS_CHANGED", retryable: false });
  }
  const ledger = prior ? structuredClone(prior) : { version: 1, manifest, deliveries: {} };
  const persist = () => saveCheckpoint(context, { publicationSubscribers: ledger });
  if (!prior) await persist();
  const failures = [];
  for (const subscriber of subscribers) {
    throwIfAborted(context.signal);
    const id = subscriber.id;
    const previous = ledger.deliveries[id] || { attempts: legacyAttempts, status: "pending" };
    if (!Number.isSafeInteger(previous.attempts) || previous.attempts < 0
      || !["pending", "dispatching", "acknowledged", "uncertain", "retry_exhausted", "blocked"].includes(previous.status)
      || (previous.status !== "pending" && previous.attempts === 0)) {
      return Result.fail("发布订阅者次数记录无效", { code: "PUBLICATION_EFFECT_HISTORY_INVALID", subscriberId: id });
    }
    if (previous.status === "acknowledged") continue;
    if (previous.status === "blocked") {
      if (previous.retryable !== false || typeof previous.error !== "string") {
        return Result.fail("发布订阅者停止记录无效", { code: "PUBLICATION_EFFECT_HISTORY_INVALID", subscriberId: id, retryable: false });
      }
      failures.push({ subscriberId: id, status: "blocked", error: previous.error, ...resultFailureMetadata(previous) });
      continue;
    }
    if (!subscriber.replaySafe && previous.attempts > 0) {
      ledger.deliveries[id] = { ...previous, status: "uncertain" };
      await persist();
      failures.push({ subscriberId: id, status: "uncertain" });
      continue;
    }
    const remaining = (subscriber.replaySafe ? 3 : 1) - previous.attempts;
    if (remaining <= 0) {
      failures.push({ subscriberId: id, status: "retry_exhausted" });
      continue;
    }
    ledger.deliveries[id] = { ...previous };
    const invoke = withRetry(async () => {
      const current = ledger.deliveries[id];
      current.attempts += 1;
      current.status = "dispatching";
      await persist();
      throwIfAborted(context.signal);
      const delivered = await eventBus.emit(ENTRY_EVENTS.PUBLISHED, event, { subscriberId: id });
      if (delivered?.listenerCount !== 1 || !Array.isArray(delivered.results) || delivered.results.length !== 1) {
        throw new Error("Publication subscriber acknowledgement is incomplete");
      }
      const rejected = delivered.results.find(result => result.status === "rejected" || result.value?.ok === false);
      if (rejected) throw rejected.status === "rejected"
        ? resultToError(Result.fail(rejected.reason || "Publication subscriber failed", resultFailureMetadata(rejected.reason)))
        : resultToError(rejected.value);
    }, { maxAttempts: remaining, baseDelayMs: 100, backoff: "exponential", signal: context.signal,
      shouldRetry: error => subscriber.replaySafe && error.retryable !== false && error.code !== "PUBLICATION_CHECKPOINT_FAILED" });
    try {
      await invoke();
    } catch (error) {
      if (error.code === "PUBLICATION_CHECKPOINT_FAILED" || context.signal?.aborted) throw error;
      const status = !subscriber.replaySafe ? "uncertain" : error.retryable === false ? "blocked" : "retry_exhausted";
      ledger.deliveries[id] = { ...ledger.deliveries[id], status, error: error.message, ...resultFailureMetadata(error) };
      await persist();
      failures.push({ subscriberId: id, status, error: error.message, ...resultFailureMetadata(error) });
      continue;
    }
    ledger.deliveries[id] = { ...ledger.deliveries[id], status: "acknowledged" };
    await persist();
  }
  if (!failures.length) return Result.ok();
  const uncertain = failures.some(failure => failure.status === "uncertain");
  const blocked = failures.some(failure => failure.status === "blocked");
  return Result.fail(uncertain ? "发布通知送达不确定，已保留记录且停止重发；内部订阅者已独立处理" : blocked ? "发布内部订阅者已停止自动重试" : "发布内部订阅者重试预算耗尽", {
    code: uncertain ? "PUBLICATION_EVENT_DELIVERY_UNCERTAIN" : blocked ? "PUBLICATION_SUBSCRIBER_BLOCKED" : "PUBLICATION_SUBSCRIBER_RETRY_EXHAUSTED",
    status: uncertain ? "delivery_uncertain" : blocked ? "blocked" : "retry_exhausted", failures, retryable: false
  });
}

module.exports = { runPublicationSubscribers };
