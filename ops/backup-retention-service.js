"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { catalogBackupArtifacts } = require("./backup-artifact-catalog.js");
const { planBackupRetention } = require("./retention-policy.js");

function createBackupRetentionService(deps = {}) {
  requireMethod(deps.repository, "listDeployArtifacts");
  requireMethod(deps.repository, "removeArtifactGroup");
  requireMethod(deps.lock, "tryAcquire");
  requireMethod(deps.lock, "release");
  requireMethod(deps.verifier, "verifyRestorePoint");
  const logger = deps.logger || createSilentLogger();
  const audit = deps.audit || { record: async () => {} };
  const now = typeof deps.now === "function" ? deps.now : () => Date.now();
  const retry = typeof deps.withRetry === "function" ? deps.withRetry : withRetry;

  async function run(options = {}) {
    const apply = options.apply === true;
    const lockResult = await deps.lock.tryAcquire({ operation: "backup_retention", apply });
    if (!lockResult?.acquired) {
      const result = Result.ok({ skipped: true, reason: "operation_lock_busy", lock: lockResult || null });
      await record("ops.backup_retention.skipped", result);
      return result;
    }
    try {
      const entries = await retryRead(() => deps.repository.listDeployArtifacts(), "list artifacts");
      const catalog = catalogBackupArtifacts(entries, {
        timestampUtcOffsetMinutes: options.policy?.timestampUtcOffsetMinutes
      });
      const plan = planBackupRetention(catalog, { ...options.policy, now: now() });
      const protectedLatest = plan.kept.filter((item) => (
        item.kind === "postgres" && item.reasons.includes("latest_restore_point")
      ));
      const verified = await verifyCandidates([...plan.deleteCandidates, ...protectedLatest]);
      const effectivePlan = mergeVerification(plan, verified);
      const limits = normalizeLimits(options.limits);
      if (effectivePlan.deletionBlockedReason) {
        const result = Result.fail(effectivePlan.deletionBlockedReason, { apply, plan: effectivePlan, limits });
        await record("ops.backup_retention.blocked", compactResult(result));
        return result;
      }
      const limitFailure = validateLimits(effectivePlan.deleteCandidates, limits);
      if (limitFailure) {
        const result = Result.fail(limitFailure, { apply, plan: effectivePlan, limits });
        await record("ops.backup_retention.blocked", compactResult(result));
        return result;
      }
      if (!apply || !effectivePlan.deleteCandidates.length) {
        const result = Result.ok({ apply, deletedGroups: 0, deletedBytes: 0, plan: effectivePlan, limits });
        await record(apply ? "ops.backup_retention.noop" : "ops.backup_retention.preview", compactResult(result));
        return result;
      }
      return await applyPlan(effectivePlan, limits);
    } catch (error) {
      logger.error("backup retention failed", error);
      const result = Result.fail(error, { apply });
      await safeRecord("ops.backup_retention.failed", compactResult(result));
      return result;
    } finally {
      await deps.lock.release(lockResult.token);
    }
  }

  async function verifyCandidates(candidates) {
    const results = new Map();
    for (const item of candidates) {
      if (item.kind !== "postgres") {
        results.set(item.id, { ok: true });
        continue;
      }
      try {
        const result = await retryRead(() => deps.verifier.verifyRestorePoint(item), `verify ${item.id}`);
        results.set(item.id, result?.ok === true ? result : { ok: false, error: result?.error || "restore validation failed" });
      } catch (error) {
        results.set(item.id, { ok: false, error: error?.message || String(error) });
      }
    }
    return results;
  }

  async function applyPlan(plan, limits) {
    const deleted = [];
    await record("ops.backup_retention.started", { summary: plan.summary, limits });
    for (const group of plan.deleteCandidates) {
      try {
        await deps.repository.removeArtifactGroup(group);
        deleted.push(group);
        await safeRecord("ops.backup_retention.group_deleted", {
          id: group.id,
          kind: group.kind,
          bytes: group.totalBytes,
          files: group.files.map((file) => file.name)
        });
      } catch (error) {
        const result = Result.fail(error, {
          apply: true,
          deletedGroups: deleted.length,
          deletedBytes: sumBytes(deleted),
          failedGroup: group.id,
          plan,
          limits
        });
        await safeRecord("ops.backup_retention.failed", compactResult(result));
        return result;
      }
    }
    const result = Result.ok({
      apply: true,
      deletedGroups: deleted.length,
      deletedBytes: sumBytes(deleted),
      plan,
      limits
    });
    await safeRecord("ops.backup_retention.completed", compactResult(result));
    return result;
  }

  function retryRead(fn, label) {
    const retryable = retry(fn, {
      maxAttempts: 3,
      baseDelayMs: 100,
      maxDelayMs: 500,
      onRetry: ({ attempt, error }) => logger.warn(`${label} retry`, { attempt, error: error?.message || String(error) })
    });
    return typeof retryable === "function" ? retryable() : retryable;
  }

  async function record(type, detail) {
    try {
      await audit.record(type, detail);
    } catch (error) {
      logger.error("backup retention audit failed", error);
      throw error;
    }
  }

  async function safeRecord(type, detail) {
    try {
      await audit.record(type, detail);
    } catch (error) {
      logger.error("backup retention audit failed", error);
    }
  }

  return { run };
}

function mergeVerification(plan, verification) {
  const deleteCandidates = [];
  const blocked = [...plan.blocked];
  const protectedValidationFailures = [];
  for (const item of plan.deleteCandidates) {
    const result = verification.get(item.id);
    if (result?.ok === true) deleteCandidates.push(item);
    else blocked.push({ ...item, reasons: ["restore_validation_failed"], validationError: result?.error || "unknown" });
  }
  for (const item of plan.kept) {
    if (item.kind !== "postgres" || !item.reasons.includes("latest_restore_point")) continue;
    const result = verification.get(item.id);
    if (result?.ok === true) continue;
    const failure = {
      ...item,
      reasons: ["protected_restore_validation_failed"],
      validationError: result?.error || "unknown"
    };
    protectedValidationFailures.push(failure);
    blocked.push(failure);
  }
  const safeCandidates = protectedValidationFailures.length ? [] : deleteCandidates;
  return {
    ...plan,
    deleteCandidates: safeCandidates,
    blocked,
    deletionBlockedReason: protectedValidationFailures.length ? "protected_restore_validation_failed" : "",
    summary: {
      ...plan.summary,
      candidateGroups: safeCandidates.length,
      candidateBytes: sumBytes(safeCandidates),
      blockedGroups: blocked.length
    }
  };
}

function validateLimits(candidates, limits) {
  if (candidates.length > limits.maxDeleteGroups) {
    return `backup retention candidate groups ${candidates.length} exceed limit ${limits.maxDeleteGroups}`;
  }
  const bytes = sumBytes(candidates);
  if (bytes > limits.maxDeleteBytes) {
    return `backup retention candidate bytes ${bytes} exceed limit ${limits.maxDeleteBytes}`;
  }
  return "";
}

function normalizeLimits(options = {}) {
  return {
    maxDeleteGroups: positiveInteger(options.maxDeleteGroups, 20),
    maxDeleteBytes: positiveInteger(options.maxDeleteBytes, 5 * 1024 ** 3)
  };
}

function compactResult(result) {
  return {
    ok: result.ok,
    error: result.error || "",
    apply: result.apply === true,
    deletedGroups: result.deletedGroups || 0,
    deletedBytes: result.deletedBytes || 0,
    summary: result.plan?.summary || null
  };
}

function requireMethod(target, name) {
  if (!target || typeof target[name] !== "function") throw new TypeError(`backup retention requires ${name}`);
  return target;
}

function positiveInteger(value, fallback) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function sumBytes(items) {
  return items.reduce((sum, item) => sum + (Number(item.totalBytes) || 0), 0);
}

function createSilentLogger() {
  return { debug() {}, info() {}, warn() {}, error() {} };
}

module.exports = {
  createBackupRetentionService,
  mergeVerification,
  normalizeLimits,
  validateLimits
};
