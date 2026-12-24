"use strict";

function backfillLowCoverageJobs(jobs = [], { now = defaultNow } = {}) {
  const examples = [];
  let changed = 0;
  const nextJobs = jobs.map((job) => {
    if (!isBulkCompletedPersonJob(job)) return job;
    const facts = Number(job.result?.facts ?? 0);
    if (!Number.isFinite(facts) || facts > 2) return job;
    if (job.result?.lowCoverage === true && job.result?.coverageStatus === "low_coverage") return job;
    changed += 1;
    if (examples.length < 20) examples.push({ jobId: job.id, personName: job.payload?.personName || "", companyName: job.payload?.companyName || "", facts });
    return {
      ...job,
      result: {
        ...(job.result || {}),
        lowCoverage: true,
        coverageStatus: "low_coverage"
      },
      updatedAt: now()
    };
  });
  return { jobs: nextJobs, changed, examples };
}

function buildLowCoverageByPersonId(jobs = []) {
  const result = new Map();
  for (const job of jobs || []) {
    if (!isBulkCompletedPersonJob(job)) continue;
    const facts = Number(job.result?.facts ?? 0);
    const personId = String(job.payload?.personId || "").trim();
    if (personId && Number.isFinite(facts) && facts <= 2) result.set(personId, { facts, jobId: job.id });
  }
  return result;
}

function isBulkCompletedPersonJob(job = {}) {
  return String(job.id || "").startsWith("job_person_enrich_")
    && job.status === "completed"
    && job.payload?.source === "bulk-ceo-enrichment";
}

function defaultNow() {
  return new Date().toISOString();
}

module.exports = {
  backfillLowCoverageJobs,
  buildLowCoverageByPersonId
};
