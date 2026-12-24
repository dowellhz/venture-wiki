"use strict";

const { randomUUID } = require("node:crypto");
const { Result } = require("../shared/result.js");

function createModelCallBudgetService({ taskId, attemptId, policy, checkpoint = null,
  saveCheckpoint, now = Date.now, createId = randomUUID, recoveryOperation = null }) {
  if (!taskId || !attemptId || typeof saveCheckpoint !== "function") throw new TypeError("Durable model budget identity and store required");
  for (const key of ["maxCalls", "maxTokens", "maxDurationMs"]) {
    if (!Number.isSafeInteger(policy?.[key]) || policy[key] <= 0) throw new TypeError(`Invalid model budget ${key}`);
  }
  const limits = { maxCalls: policy.maxCalls, maxTokens: policy.maxTokens, maxDurationMs: policy.maxDurationMs };
  const initial = { version: 1, taskId, limits, startedAt: now(), calls: [] };
  let current = structuredClone(checkpoint || initial);
  validateCheckpoint(current, taskId, limits);
  let pending = Promise.resolve();
  let revision = 0;
  let lastFailure;
  let reloadRequired = false;

  function mutate(change) {
    const expectedRevision = revision;
    const operation = pending.then(async () => {
      if (reloadRequired || expectedRevision !== revision) return lastFailure;
      const next = structuredClone(current);
      const result = change(next);
      if (!result.ok || result.duplicate) return result;
      try {
        const saved = await saveCheckpoint(structuredClone(next));
        if (saved?.ok !== true || saved.conflict) {
          reloadRequired = true;
          lastFailure = failure("MODEL_BUDGET_STORAGE_UNCONFIRMED", "Budget write was not confirmed; reload required");
          revision += 1;
          return lastFailure;
        }
      } catch {
        reloadRequired = true;
        lastFailure = failure("MODEL_BUDGET_STORAGE_UNCERTAIN", "Budget write result is uncertain; reload required");
        revision += 1;
        return lastFailure;
      }
      current = next;
      return result;
    });
    pending = operation.then(() => undefined, () => undefined);
    return operation;
  }

  function reserve({ operation, model, requestRevision, maxTokens, operationBudget } = {}) {
    return mutate(next => {
      if (!operation || !model || !requestRevision || !Number.isSafeInteger(maxTokens) || maxTokens <= 0) {
        return failure("MODEL_BUDGET_INVALID_REQUEST", "Model call identity and token reservation required");
      }
      const stage = reserveOperation(next, operation, operationBudget);
      if (!stage.ok) return stage;
      const at = now();
      const consumed = next.calls.reduce((sum, call) => sum + chargedTokens(call), next.migrationReserve?.tokens || 0);
      const callCount = next.calls.length + (next.migrationReserve?.calls || 0);
      // Only the first owned recovery reservation can open a fixed window.
      // Persist it atomically with that call. Count and token limits never change.
      if (recoveryOperation && operation === recoveryOperation && !next.serviceRecovery && at >= budgetDeadline(next)) {
        next.serviceRecovery = { operation, issuedAt: at, expiresAt: at + Math.min(limits.maxDurationMs, 48 * 3600000) };
      }
      if (at < next.startedAt || at >= budgetDeadline(next)
        || callCount >= next.limits.maxCalls || maxTokens > next.limits.maxTokens - consumed) {
        return failure("MODEL_BUDGET_EXHAUSTED", "Model call budget exhausted; existing artifacts remain available");
      }
      const reservationId = createId();
      if (!reservationId || next.calls.some(call => call.id === reservationId)) {
        return failure("MODEL_BUDGET_ID_CONFLICT", "Model call reservation identity already exists");
      }
      next.calls.push({ id: reservationId, attemptId, operation, model, requestRevision,
        reservedTokens: maxTokens, status: "reserved", startedAt: at });
      next.updatedAt = at;
      return Result.ok({ reservationId });
    });
  }

  function settle({ reservationId, status, actualTokens = null } = {}) {
    return mutate(next => {
      const call = next.calls.find(item => item.id === reservationId);
      if (!call || call.attemptId !== attemptId) return failure("MODEL_BUDGET_OWNER_CONFLICT", "Reservation belongs to another execution attempt");
      if (!["succeeded", "uncertain"].includes(status)
        || (actualTokens !== null && (!Number.isSafeInteger(actualTokens) || actualTokens < 0))
        || (status === "uncertain" && actualTokens !== null)) {
        return failure("MODEL_BUDGET_INVALID_RESULT", "Invalid model call settlement");
      }
      if (call.status === status && (call.actualTokens ?? null) === actualTokens) return Result.ok({ duplicate: true, reservationId });
      if (call.status === "succeeded") return failure("MODEL_BUDGET_TERMINAL_CONFLICT", "Settled model usage cannot regress or change");
      Object.assign(call, { status, actualTokens, completedAt: now() });
      next.updatedAt = call.completedAt;
      return Result.ok({ reservationId });
    });
  }

  return { reserve, settle, snapshot: () => structuredClone(current) };
}

function reserveOperation(checkpoint, operation, requested) {
  const existing = Object.hasOwn(checkpoint.operationBudgets || {}, operation)
    ? checkpoint.operationBudgets[operation] : null;
  if (requested !== undefined && (!requested || !Number.isSafeInteger(requested.maxCalls) || requested.maxCalls <= 0
    || !Number.isSafeInteger(requested.priorCalls) || requested.priorCalls < 0)) {
    return failure("MODEL_BUDGET_INVALID_REQUEST", "Invalid operation call budget or historical count");
  }
  if (!existing && !requested) return Result.ok();
  const recordedCalls = checkpoint.calls.filter(call => call.operation === operation).length;
  const maxCalls = Math.min(existing?.maxCalls ?? requested.maxCalls, requested?.maxCalls ?? existing.maxCalls);
  // Legacy domain attempts cannot be correlated reliably with existing ledger calls.
  // Reserve them conservatively on first adoption; never refund that allocation.
  const historicalCalls = existing
    ? Math.max(existing.historicalCalls, (requested?.priorCalls || 0) - recordedCalls)
    : requested.priorCalls;
  if (recordedCalls + historicalCalls >= maxCalls) {
    return failure("MODEL_OPERATION_BUDGET_EXHAUSTED", "Operation call budget exhausted; existing artifacts remain available");
  }
  checkpoint.operationBudgets = { ...checkpoint.operationBudgets, [operation]: { maxCalls, historicalCalls } };
  return Result.ok();
}

function chargedTokens(call) {
  return call.status === "succeeded" && call.actualTokens !== null && call.actualTokens !== undefined
    ? call.actualTokens : call.reservedTokens;
}

function budgetDeadline(checkpoint) {
  const original = checkpoint.startedAt + checkpoint.limits.maxDurationMs;
  const grant = checkpoint.serviceRecovery;
  if (!grant) return original;
  if (!grant.operation || !Number.isSafeInteger(grant.issuedAt) || grant.issuedAt < original
    || grant.expiresAt !== grant.issuedAt + Math.min(checkpoint.limits.maxDurationMs, 48 * 3600000)) {
    throw new TypeError("Invalid model service recovery window");
  }
  return grant.expiresAt;
}

function validateCheckpoint(checkpoint, taskId, limits) {
  if (checkpoint.version !== 1 || checkpoint.taskId !== taskId || !Array.isArray(checkpoint.calls)
    || !Number.isSafeInteger(checkpoint.startedAt) || checkpoint.startedAt < 0
    || Object.keys(limits).some(key => checkpoint.limits?.[key] !== limits[key])) {
    throw new TypeError("Model budget checkpoint identity or policy incompatible; explicit migration required");
  }
  budgetDeadline(checkpoint);
  if (checkpoint.serviceRecovery && !checkpoint.calls.some(call => call.operation === checkpoint.serviceRecovery.operation
    && call.startedAt === checkpoint.serviceRecovery.issuedAt)) throw new TypeError("Missing recovery reservation");
  if (checkpoint.migration || checkpoint.migrationReserve) {
    const reserve = checkpoint.migrationReserve;
    const grant = checkpoint.migration?.recoveryGrant;
    if (reserve?.version !== 1 || reserve.usageUnknown !== true || checkpoint.migration?.version !== 1
      || checkpoint.migration.history?.usageUnknown !== true || grant?.id !== "initial-bounded-recovery-v1"
      || [reserve.calls, reserve.tokens, grant.maxCalls, grant.maxTokens].some(value => !Number.isSafeInteger(value) || value <= 0)
      || limits.maxCalls !== reserve.calls + grant.maxCalls || limits.maxTokens !== reserve.tokens + grant.maxTokens
      || checkpoint.startedAt + limits.maxDurationMs !== grant.expiresAt || grant.issuedAt !== checkpoint.migration.migratedAt) {
      throw new TypeError("Invalid historical model budget reserve; explicit migration required");
    }
  }
  if (checkpoint.operationBudgets !== undefined) {
    if (!checkpoint.operationBudgets || typeof checkpoint.operationBudgets !== "object" || Array.isArray(checkpoint.operationBudgets)
      || Object.entries(checkpoint.operationBudgets).some(([operation, budget]) => !operation || !budget
        || !Number.isSafeInteger(budget.maxCalls) || budget.maxCalls <= 0
        || !Number.isSafeInteger(budget.historicalCalls) || budget.historicalCalls < 0)) {
      throw new TypeError("Invalid operation budget history; explicit migration required");
    }
  }
  const ids = new Set();
  for (const call of checkpoint.calls) {
    if (!call.id || ids.has(call.id) || !call.attemptId || !call.operation || !call.model || !call.requestRevision
      || !["reserved", "uncertain", "succeeded"].includes(call.status)
      || !Number.isSafeInteger(call.reservedTokens) || call.reservedTokens <= 0
      || !Number.isSafeInteger(call.startedAt) || call.startedAt < checkpoint.startedAt
      || (call.actualTokens != null && (!Number.isSafeInteger(call.actualTokens) || call.actualTokens < 0))
      || (call.status !== "succeeded" && call.actualTokens != null)) {
      throw new TypeError("Invalid historical model call budget; cannot reset consumption");
    }
    ids.add(call.id);
  }
}

function failure(code, message) { return Result.fail(message, { code, retryable: false }); }

module.exports = { budgetDeadline, createModelCallBudgetService, validateModelBudgetCheckpoint: validateCheckpoint };
