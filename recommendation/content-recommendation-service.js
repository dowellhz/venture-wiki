"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { deterministicId } = require("../content-relation/relation-model.js");
const { createCache } = require("../shared/cache.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const DEFAULT_RESULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_STALE_GRACE_MS = 24 * 60 * 60 * 1000;

function createContentRecommendationService({
  repository,
  processors = {},
  appendAuditEvent = async () => {},
  now = () => new Date(),
  resultTtlMs = DEFAULT_RESULT_TTL_MS,
  staleGraceMs = DEFAULT_STALE_GRACE_MS,
  readCache = createCache({
    name: "content-recommendation-current",
    ttlMs: 60_000,
    maxSize: 2_000
  })
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function read({
    recommendationType,
    subjectRefType,
    subjectRefId,
    limit = 10
  } = {}) {
    const subject = normalizeSubject({ recommendationType, subjectRefType, subjectRefId });
    if (subject.ok === false) return subject;
    const generation = await loadCurrentGeneration(subject);
    const freshness = generationFreshness(generation, { now: dateNow(now), staleGraceMs });
    if (freshness !== "fresh" && generation?.rebuildPending !== true) {
      await enqueue({ ...subject, reason: generation ? "generation_stale" : "generation_missing" });
    }
    if (!generation || freshness === "expired") {
      return Result.ok({
        ...subject,
        recommendation: true,
        recommendationStatus: "pending",
        freshness: generation ? "expired" : "missing",
        items: []
      });
    }
    return Result.ok({
      ...subject,
      recommendation: true,
      recommendationStatus: generation.results.length ? "ready" : "no_matches",
      algorithmVersion: generation.algorithmVersion,
      generationId: generation.id,
      generatedAt: generation.generatedAt,
      freshness,
      ...generation.data,
      items: generation.results.slice(0, safeLimit(limit)).map((item) => ({
        candidateRefType: item.candidateRefType,
        candidateRefId: item.candidateRefId,
        rank: item.rank,
        score: item.score,
        displayPercent: item.displayPercent,
        reasons: item.reasons || [],
        ...(item.data || {})
      }))
    });
  }

  async function enqueue(input = {}) {
    const subject = normalizeSubject(input);
    if (subject.ok === false) return subject;
    readCache.delete(subjectCacheKey(subject));
    return repository.enqueueTask({
      id: deterministicId("recommendation_task", [
        subject.recommendationType,
        subject.subjectRefType,
        subject.subjectRefId
      ].join(":")),
      ...subject,
      requestedRevision: input.requestedRevision || "",
      data: {
        reason: input.reason || "",
        actor: input.actor || "recommendation.service"
      }
    });
  }

  async function rebuild(input = {}) {
    const subject = normalizeSubject(input);
    if (subject.ok === false) return subject;
    const processor = processors[subject.recommendationType];
    if (!processor?.generate) {
      return Result.fail(`recommendation processor unavailable: ${subject.recommendationType}`);
    }
    const generated = await withRetry(
      () => processor.generate(subject),
      { maxAttempts: 2, baseDelayMs: 250, maxDelayMs: 1000 }
    )();
    if (generated?.ok === false) return generated;
    const generatedAt = dateNow(now);
    const generationId = deterministicId("recommendation_generation", [
      subject.recommendationType,
      subject.subjectRefType,
      subject.subjectRefId,
      generated.algorithmVersion || processor.algorithmVersion || "",
      generated.subjectRevision || "",
      generated.corpusVersion || "",
      generated.feedbackRevision || "",
      generatedAt.toISOString()
    ].join(":"));
    const items = normalizeGeneratedItems(generated.items, generationId);
    const result = await repository.publishGeneration({
      id: generationId,
      ...subject,
      algorithmVersion: generated.algorithmVersion || processor.algorithmVersion || "",
      subjectRevision: generated.subjectRevision || "",
      corpusVersion: generated.corpusVersion || "",
      feedbackRevision: generated.feedbackRevision || "",
      generatedAt: generatedAt.toISOString(),
      expiresAt: new Date(generatedAt.getTime() + resultTtlMs).toISOString(),
      data: generated.data || {}
    }, items);
    if (result.ok === false) return result;
    readCache.delete(subjectCacheKey(subject));
    await audit.record("content.recommendation.generated", {
      ...subject,
      generationId,
      resultCount: items.length
    });
    return Result.ok({ ...subject, generationId, resultCount: items.length });
  }

  async function runOnce({ limit = 10 } = {}) {
    const tasks = await repository.claimTasks({ limit });
    const summary = { processed: 0, completed: 0, failed: 0, tasks: [] };
    for (const task of tasks) {
      summary.processed += 1;
      try {
        const result = await rebuild(task);
        if (result.ok === false) throw new Error(result.error || "recommendation rebuild failed");
        await repository.completeTask(task.id, {
          generationId: result.generationId,
          resultCount: result.resultCount
        });
        summary.completed += 1;
        summary.tasks.push({ id: task.id, status: "completed", generationId: result.generationId });
      } catch (error) {
        const retry = recommendationRetry(task, dateNow(now));
        await repository.failTask(task.id, {
          error: error?.message || String(error),
          nextAttemptAt: retry.nextAttemptAt,
          terminal: retry.terminal
        });
        summary.failed += 1;
        summary.tasks.push({
          id: task.id,
          status: retry.terminal ? "dead_letter" : "failed",
          error: error?.message || String(error)
        });
      }
    }
    return Result.ok(summary);
  }

  async function invalidate({
    subjectRefType,
    subjectRefId,
    recommendationTypes = []
  } = {}) {
    const result = await repository.invalidateSubject({
      subjectRefType,
      subjectRefId,
      recommendationTypes
    });
    if (!recommendationTypes.length) {
      readCache.clear();
    } else {
      for (const recommendationType of recommendationTypes) {
        readCache.delete(subjectCacheKey({ recommendationType, subjectRefType, subjectRefId }));
      }
    }
    return result;
  }

  async function loadCurrentGeneration(subject) {
    const key = subjectCacheKey(subject);
    const cached = readCache.get(key);
    if (cached !== undefined) return cached;
    const pending = repository.readCurrentGeneration({ ...subject, limit: 100 });
    readCache.set(key, pending);
    try {
      const generation = await pending;
      readCache.set(key, generation);
      return generation;
    } catch (error) {
      readCache.delete(key);
      throw error;
    }
  }

  async function reconcile({ limit = 500 } = {}) {
    let enqueued = 0;
    const details = {};
    for (const [recommendationType, processor] of Object.entries(processors)) {
      const corpusVersion = processor.readCorpusVersion
        ? await processor.readCorpusVersion()
        : "";
      const result = await repository.enqueueMissingTasks({
        recommendationType,
        subjectRefType: processor.subjectRefType,
        algorithmVersion: processor.algorithmVersion || "",
        subjectKind: processor.subjectKind || "company",
        corpusVersion,
        limit
      });
      if (result.ok === false) return result;
      details[recommendationType] = result.enqueued || 0;
      enqueued += result.enqueued || 0;
    }
    return Result.ok({ enqueued, details });
  }

  return { enqueue, invalidate, read, rebuild, reconcile, runOnce };
}

function subjectCacheKey(subject = {}) {
  return [
    subject.recommendationType,
    subject.subjectRefType,
    subject.subjectRefId
  ].join(":");
}

function safeLimit(value) {
  return Math.max(1, Math.min(Number(value || 10), 100));
}

function normalizeGeneratedItems(items = [], generationId = "") {
  return (Array.isArray(items) ? items : []).map((item, index) => ({
    id: deterministicId("recommendation_result", [
      generationId,
      item.candidateRefType,
      item.candidateRefId
    ].join(":")),
    candidateRefType: String(item.candidateRefType || "").trim(),
    candidateRefId: String(item.candidateRefId || "").trim(),
    rank: index + 1,
    score: Number.isFinite(Number(item.score)) ? Number(item.score) : null,
    displayPercent: Number.isFinite(Number(item.displayPercent))
      ? Math.max(0, Math.min(100, Math.round(Number(item.displayPercent))))
      : null,
    reasons: Array.isArray(item.reasons) ? item.reasons : [],
    data: item.data || {}
  })).filter((item) => item.candidateRefType && item.candidateRefId);
}

function generationFreshness(generation, { now = new Date(), staleGraceMs = DEFAULT_STALE_GRACE_MS } = {}) {
  if (!generation) return "missing";
  if (generation.rebuildPending === true) return "stale";
  const expiresAt = Date.parse(generation.expiresAt || "");
  if (!Number.isFinite(expiresAt) || expiresAt > now.getTime()) return "fresh";
  return now.getTime() - expiresAt <= staleGraceMs ? "stale" : "expired";
}

function recommendationRetry(task = {}, current = new Date()) {
  const attempts = Number(task.attempts || 0);
  const terminal = attempts >= 5;
  const delayMs = Math.min(30 * 60 * 1000, 15_000 * (2 ** Math.max(0, attempts - 1)));
  return {
    terminal,
    nextAttemptAt: terminal ? null : new Date(current.getTime() + delayMs).toISOString()
  };
}

function normalizeSubject(input = {}) {
  const recommendationType = String(input.recommendationType || "").trim();
  const subjectRefType = String(input.subjectRefType || "").trim();
  const subjectRefId = String(input.subjectRefId || "").trim();
  if (!recommendationType || !subjectRefType || !subjectRefId) {
    return Result.fail("recommendationType, subjectRefType and subjectRefId are required");
  }
  return { recommendationType, subjectRefType, subjectRefId };
}

function dateNow(now) {
  const value = now();
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

module.exports = {
  DEFAULT_RESULT_TTL_MS,
  DEFAULT_STALE_GRACE_MS,
  createContentRecommendationService,
  generationFreshness,
  normalizeGeneratedItems,
  recommendationRetry,
  subjectCacheKey
};
