"use strict";

const { createProductionRuntimeUnitCatalog } = require("../core/production-runtime-units.js");

const CONTRACT_FAILURE_PATTERNS = Object.freeze([
  /writeEntry or updateAutoRemediationState is required/iu,
  /DATA_ACCESS_CAPABILITY_MISSING/iu,
  /missing required capabilities/iu,
  /runPublicationEffects is not a function/iu,
  /Unsupported ingest worker job/iu
]);

async function checkWorkerJobAcceptance({
  query,
  since,
  now = new Date().toISOString(),
  publicationQueueMaxAgeMs = 5 * 60 * 1000,
  catalog = createProductionRuntimeUnitCatalog()
} = {}) {
  if (typeof query !== "function") throw new Error("Worker job acceptance query is required");
  const sinceIso = normalizeTimestamp(since, "since");
  const nowIso = normalizeTimestamp(now, "now");
  const failures = await query(
    `SELECT job_type, error, count(*)::int AS count
       FROM wiki_jobs
      WHERE status = 'failed' AND updated_at >= $1::timestamptz
      GROUP BY job_type, error
      ORDER BY count(*) DESC, job_type, error`,
    [sinceIso]
  );
  const active = await query(
    `SELECT job_type, status, count(*)::int AS count
       FROM wiki_jobs
      WHERE status IN ('queued', 'running') AND updated_at >= $1::timestamptz
      GROUP BY job_type, status
      ORDER BY job_type, status`,
    [sinceIso]
  );
  const stalePublication = await query(
    `SELECT id, updated_at
       FROM wiki_jobs
      WHERE job_type = 'entry-publication-effects'
        AND status = 'queued'
        AND updated_at < $1::timestamptz - ($2::bigint * interval '1 millisecond')
      ORDER BY updated_at
      LIMIT 20`,
    [nowIso, normalizeDuration(publicationQueueMaxAgeMs)]
  );
  const failureRows = normalizeRows(failures);
  const activeRows = normalizeRows(active);
  const contractFailures = failureRows.filter((row) => (
    CONTRACT_FAILURE_PATTERNS.some((pattern) => pattern.test(String(row.error || "")))
  ));
  const unregisteredActive = activeRows.filter((row) => !catalog.ownerOfJobType(String(row.job_type || "")));
  const stalePublicationJobs = normalizeRows(stalePublication);
  return Object.freeze({
    ok: contractFailures.length === 0
      && unregisteredActive.length === 0
      && stalePublicationJobs.length === 0,
    since: sinceIso,
    now: nowIso,
    failedJobs: Object.freeze(failureRows),
    contractFailures: Object.freeze(contractFailures),
    unregisteredActive: Object.freeze(unregisteredActive),
    stalePublicationJobs: Object.freeze(stalePublicationJobs)
  });
}

function normalizeTimestamp(value, name) {
  const timestamp = new Date(value || "").toISOString();
  if (!Number.isFinite(Date.parse(timestamp))) throw new Error(`Invalid ${name} timestamp`);
  return timestamp;
}

function normalizeDuration(value) {
  const duration = Number(value);
  if (!Number.isSafeInteger(duration) || duration < 0) {
    throw new Error("Invalid publication queue maximum age");
  }
  return duration;
}

function normalizeRows(result) {
  return Object.freeze((result?.rows || []).map((row) => Object.freeze({ ...row })));
}

module.exports = {
  CONTRACT_FAILURE_PATTERNS,
  checkWorkerJobAcceptance
};
