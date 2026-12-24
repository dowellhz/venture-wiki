"use strict";

const crypto = require("node:crypto");
const { Result } = require("../shared/result.js");

function createFinancingReportScheduleManifestService({
  repository,
  workerId,
  leaseMs = 30 * 60 * 1000,
  now = () => new Date(),
  createLeaseToken = () => crypto.randomUUID()
} = {}) {
  assertRepository(repository);
  const owner = requiredString(workerId, "workerId");
  const leaseDuration = boundedLease(leaseMs);

  async function readScheduleState(scheduleKeys = []) {
    const runs = await repository.readRuns(scheduleKeys);
    return {
      lastRuns: Object.fromEntries((runs || []).map((run) => [run.scheduleKey, {
        kind: run.kind,
        variant: run.variant,
        from: run.from,
        to: run.to,
        title: run.title,
        status: run.status,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        error: run.lastError
      }]))
    };
  }

  async function claim(job) {
    try {
      const leaseToken = requiredString(createLeaseToken(), "leaseToken");
      const result = await repository.claimRun({
        job,
        workerId: owner,
        leaseToken,
        leaseMs: leaseDuration,
        now: now()
      });
      if (!result?.claimed) {
        return Result.ok({ claimed: false, reason: result?.run?.status || "unavailable", run: result?.run || null });
      }
      return Result.ok({ claimed: true, leaseToken, run: result.run });
    } catch (error) {
      return Result.fail(error, { claimed: false });
    }
  }

  async function renew(scheduleKey, leaseToken) {
    try {
      const result = await repository.renewRun({
        scheduleKey,
        workerId: owner,
        leaseToken,
        leaseMs: leaseDuration,
        now: now()
      });
      return result?.renewed
        ? Result.ok({ renewed: true, run: result.run })
        : Result.fail("report schedule lease lost", { renewed: false });
    } catch (error) {
      return Result.fail(error, { renewed: false });
    }
  }

  async function complete(scheduleKey, leaseToken, checkpoint = {}) {
    return transition("completeRun", scheduleKey, leaseToken, { checkpoint });
  }

  async function fail(scheduleKey, leaseToken, error, checkpoint = {}) {
    return transition("failRun", scheduleKey, leaseToken, { checkpoint, error });
  }

  async function transition(method, scheduleKey, leaseToken, payload) {
    try {
      const result = await repository[method]({
        scheduleKey,
        workerId: owner,
        leaseToken,
        now: now(),
        ...payload
      });
      return result?.applied
        ? Result.ok({ applied: true, run: result.run })
        : Result.fail("report schedule lease lost", { applied: false });
    } catch (error) {
      return Result.fail(error, { applied: false });
    }
  }

  return Object.freeze({ claim, complete, fail, readScheduleState, renew });
}

function assertRepository(repository) {
  const required = ["claimRun", "completeRun", "failRun", "readRuns", "renewRun"];
  const missing = required.filter((method) => typeof repository?.[method] !== "function");
  if (missing.length) throw new TypeError(`report schedule manifest repository required: ${missing.join(",")}`);
}

function boundedLease(value) {
  const normalized = Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 1_000 || normalized > 86_400_000) {
    throw new TypeError("leaseMs must be between 1000 and 86400000");
  }
  return normalized;
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new TypeError(`${label} required`);
  return normalized;
}

module.exports = { createFinancingReportScheduleManifestService };
