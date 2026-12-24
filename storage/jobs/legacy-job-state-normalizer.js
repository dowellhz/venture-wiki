"use strict";

const LEGACY_JOB_CODES = Object.freeze({
  APP_STATE_JOBS_PRESENT: "legacy_job_state.app_state_jobs_present",
  JOB_TABLE_MISSING_LEGACY_JOB: "legacy_job_state.job_table_missing_legacy_job",
  JOB_PAYLOAD_INVALID: "legacy_job_state.job_payload_invalid",
  JOB_DUPLICATE_ID: "legacy_job_state.job_duplicate_id"
});

function normalizeLegacyJobState(bundle = {}) {
  const legacyJobs = bundle.legacyJobs;
  const jobRows = Array.isArray(bundle.jobs) ? bundle.jobs : [];
  const jobIds = new Set(jobRows.map((job) => String(job.id || "").trim()).filter(Boolean));
  const repairs = [];
  const issues = [];
  const jobsToUpsert = [];

  if (legacyJobs === undefined || legacyJobs === null || (Array.isArray(legacyJobs) && !legacyJobs.length)) {
    return { value: { legacyJobs: [], jobsToUpsert: [] }, patch: {}, repairs, issues };
  }
  if (!Array.isArray(legacyJobs)) {
    issues.push(issue(LEGACY_JOB_CODES.JOB_PAYLOAD_INVALID, "blocking", "wiki_app_state.jobs", "Legacy app-state jobs value is not an array."));
    return { value: { legacyJobs: [], jobsToUpsert: [] }, patch: {}, repairs, issues };
  }

  repairs.push(repair(LEGACY_JOB_CODES.APP_STATE_JOBS_PRESENT, "wiki_app_state.jobs", legacyJobs.length, 0, "wiki_app_state"));
  const seen = new Set();
  for (const job of legacyJobs) {
    const id = String(job?.id || "").trim();
    if (!id) {
      issues.push(issue(LEGACY_JOB_CODES.JOB_PAYLOAD_INVALID, "blocking", "jobs[].id", "Legacy job is missing id."));
      continue;
    }
    if (seen.has(id)) {
      issues.push(issue(LEGACY_JOB_CODES.JOB_DUPLICATE_ID, "blocking", "jobs[].id", `Duplicate legacy job id: ${id}`));
      continue;
    }
    seen.add(id);
    if (!jobIds.has(id)) {
      jobsToUpsert.push(job);
      repairs.push(repair(LEGACY_JOB_CODES.JOB_TABLE_MISSING_LEGACY_JOB, `wiki_jobs.${id}`, "", id, "wiki_app_state.jobs"));
    }
  }

  const patch = {};
  if (!issues.some((item) => item.severity === "blocking")) {
    patch.jobsToUpsert = jobsToUpsert;
    patch.clearLegacyJobs = true;
  }
  return { value: { legacyJobs, jobsToUpsert }, patch, repairs, issues };
}

function repair(code, path, before, after, source = "") {
  return { code, severity: "repairable", path, before, after, source, message: code };
}

function issue(code, severity, path, message, source = "") {
  return { code, severity, path, message, source };
}

module.exports = {
  LEGACY_JOB_CODES,
  normalizeLegacyJobState
};
