"use strict";

const { stableSerialize } = require("../../shared/derived-artifact-model.js");

function createPersonMaintenanceCommandService({ repository, batchSize = 100 } = {}) {
  if (!repository?.commitPersonMaintenanceBatch) {
    throw new Error("person maintenance repository is required");
  }
  const safeBatchSize = Math.max(1, Math.min(200, Number(batchSize) || 100));

  async function commitChanges({ entryChanges = [], jobChanges = [] } = {}) {
    let entries = 0;
    let jobs = 0;
    const batches = Math.max(
      Math.ceil(entryChanges.length / safeBatchSize),
      Math.ceil(jobChanges.length / safeBatchSize)
    );
    for (let index = 0; index < batches; index += 1) {
      const result = await repository.commitPersonMaintenanceBatch({
        entries: entryChanges.slice(index * safeBatchSize, (index + 1) * safeBatchSize),
        jobs: jobChanges.slice(index * safeBatchSize, (index + 1) * safeBatchSize)
      });
      if (!result?.ok) {
        throw Object.assign(new Error(result?.error || "Person maintenance commit failed"), {
          ...(result?.code ? { code: result.code } : {}),
          ...(result?.retryable !== undefined ? { retryable: result.retryable } : {}),
          committedEntries: entries,
          committedJobs: jobs,
          failedBatch: index + 1
        });
      }
      entries += Number(result.entries || 0);
      jobs += Number(result.jobs || 0);
    }
    return { ok: true, entries, jobs, batches };
  }

  return { commitChanges };
}

function buildEntryChanges(entries = [], baselineEntries = []) {
  const baseline = new Map((baselineEntries || []).filter(entry => entry?.id).map(entry => [entry.id, entry]));
  return Array.from(new Map((entries || []).filter(entry => entry?.id).map(entry => [entry.id, entry])).values())
    .filter(entry => {
      const before = baseline.get(entry.id);
      return !before || comparableEntry(before) !== comparableEntry(entry);
    })
    .map(entry => ({
      entry,
      expectedRevision: baseline.has(entry.id)
        ? normalizeRevision(baseline.get(entry.id)?.entryRevision)
        : null
    }));
}

function buildLowCoverageJobChanges(jobs = [], baselineJobs = []) {
  const baseline = new Map((baselineJobs || []).filter(job => job?.id).map(job => [job.id, job]));
  return (jobs || []).filter(job => {
    const before = baseline.get(job?.id);
    return before
      && before.result?.lowCoverage !== true
      && job.result?.lowCoverage === true
      && job.result?.coverageStatus === "low_coverage";
  }).map(job => ({
    job,
    expectedVersion: normalizeRevision(baseline.get(job.id)?.version),
    expectedFacts: Number(baseline.get(job.id)?.result?.facts ?? 0)
  }));
}

function comparableEntry(entry = {}) {
  const value = { ...entry };
  delete value.entryRevision;
  return stableSerialize(value);
}

function normalizeRevision(value) {
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error("Person maintenance snapshot revision is invalid");
  }
  return revision;
}

module.exports = {
  createPersonMaintenanceCommandService,
  buildEntryChanges,
  buildLowCoverageJobChanges
};
