"use strict";

const { Result } = require("../shared/result.js");

function createDeploymentArtifactRetentionService(deps = {}) {
  requireMethod(deps.repository, "listArtifacts");
  requireMethod(deps.repository, "removeArtifact");
  requireMethod(deps.lock, "tryAcquire");
  requireMethod(deps.lock, "release");
  const logger = deps.logger || { info() {}, warn() {}, error() {} };
  const audit = deps.audit || { record: async () => {} };

  async function run(options = {}) {
    const apply = options.apply === true;
    const lockResult = await deps.lock.tryAcquire({ operation: "deployment_artifact_retention", apply });
    if (!lockResult?.acquired) {
      return Result.ok({ skipped: true, reason: "operation_lock_busy", lock: lockResult || null });
    }
    try {
      const artifacts = await deps.repository.listArtifacts();
      const plan = planDeploymentArtifactRetention(artifacts, options.policy);
      const limitError = validateDeletionLimits(plan.deleteCandidates, options.limits || options.policy);
      if (limitError) return Result.fail(limitError, { apply, plan });
      if (!apply || plan.deleteCandidates.length === 0) {
        const result = Result.ok({ apply, deletedGroups: 0, deletedBytes: 0, plan });
        await audit.record("ops.deployment_artifact_retention.preview", compact(result));
        return result;
      }
      const deleted = [];
      for (const artifact of plan.deleteCandidates) {
        await deps.repository.removeArtifact(artifact);
        deleted.push(artifact);
        await audit.record("ops.deployment_artifact_retention.deleted", summarize(artifact));
      }
      const result = Result.ok({
        apply: true,
        deletedGroups: deleted.length,
        deletedBytes: sumBytes(deleted),
        plan
      });
      await audit.record("ops.deployment_artifact_retention.completed", compact(result));
      return result;
    } catch (error) {
      logger.error("deployment artifact retention failed", error);
      const result = Result.fail(error, { apply });
      try { await audit.record("ops.deployment_artifact_retention.failed", compact(result)); } catch {}
      return result;
    } finally {
      await deps.lock.release(lockResult.token);
    }
  }

  return { run };
}

function planDeploymentArtifactRetention(artifacts = [], policy = {}) {
  const releases = artifacts.filter((item) => item.kind === "release").sort(newestFirst);
  const dependencies = artifacts.filter((item) => item.kind === "dependency").sort(newestFirst);
  const keepLatest = Math.max(2, Math.floor(Number(policy.keepLatestReleases) || 3));
  const explicitlyProtected = Array.isArray(policy.protectedReleases) ? policy.protectedReleases : [];
  const protectedReleaseNames = new Set(
    [
      policy.currentRelease,
      policy.previousRelease,
      ...explicitlyProtected,
      ...releases.slice(0, keepLatest).map((item) => item.name)
    ]
      .map(normalizeReleaseName)
      .filter(Boolean)
  );
  const keptReleases = releases.filter((item) => protectedReleaseNames.has(item.name));
  const protectedDependencies = new Set(keptReleases.map((item) => item.dependencyName).filter(Boolean));
  const keptDependencies = dependencies.filter((item) => protectedDependencies.has(item.name));
  const deleteCandidates = [
    ...releases.filter((item) => !protectedReleaseNames.has(item.name)),
    ...dependencies.filter((item) => !protectedDependencies.has(item.name))
  ];
  return {
    kept: [...keptReleases, ...keptDependencies],
    deleteCandidates,
    protectedReleaseNames: [...protectedReleaseNames],
    protectedDependencyNames: [...protectedDependencies],
    summary: {
      releases: releases.length,
      dependencies: dependencies.length,
      candidateGroups: deleteCandidates.length,
      candidateBytes: sumBytes(deleteCandidates)
    }
  };
}

function validateDeletionLimits(candidates, limits = {}) {
  const maxGroups = nonNegativeInteger(limits.maxDeleteGroups, 20);
  const maxBytes = nonNegativeInteger(limits.maxDeleteBytes, 10 * 1024 ** 3);
  if (candidates.length > maxGroups) return `deployment artifact groups ${candidates.length} exceed limit ${maxGroups}`;
  const bytes = sumBytes(candidates);
  if (bytes > maxBytes) return `deployment artifact bytes ${bytes} exceed limit ${maxBytes}`;
  return "";
}

function normalizeReleaseName(value) {
  const text = String(value || "").trim().replace(/^releases\//, "");
  return text && !text.includes("/") && !text.startsWith(".") ? text : "";
}

function newestFirst(left, right) {
  return Number(right.modifiedAt || 0) - Number(left.modifiedAt || 0) || right.name.localeCompare(left.name);
}

function nonNegativeInteger(value, fallback) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function sumBytes(items) {
  return items.reduce((sum, item) => sum + (Number(item.totalBytes) || 0), 0);
}

function summarize(item) {
  return { kind: item.kind, name: item.name, bytes: Number(item.totalBytes) || 0 };
}

function compact(result) {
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
  if (!target || typeof target[name] !== "function") throw new TypeError(`deployment artifact retention requires ${name}`);
}

module.exports = {
  createDeploymentArtifactRetentionService,
  normalizeReleaseName,
  planDeploymentArtifactRetention,
  validateDeletionLimits
};
