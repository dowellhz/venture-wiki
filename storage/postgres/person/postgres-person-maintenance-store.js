"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

const MAX_BATCH_ENTRIES = 200;
const MAX_BATCH_JOBS = 200;

function createPostgresPersonMaintenanceStore({
  query,
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient
} = {}) {
  async function readPersonMaintenanceState({ includeJobs = false } = {}) {
    const [entryRows, taxonomyRows, jobRows] = await Promise.all([
      query(`SELECT data, revision FROM wiki_entries
        WHERE entry_type IN ('人物', '公司') ORDER BY id`),
      query("SELECT value FROM wiki_app_state WHERE key='companyTaxonomy' LIMIT 1"),
      includeJobs ? query(`SELECT data, job_type, status, payload, result, version FROM wiki_jobs
        WHERE id LIKE 'job_person_enrich_%'
          AND job_type='person-ceo-enrichment'
          AND status='completed'
          AND payload->>'source'='bulk-ceo-enrichment'
        ORDER BY id`) : Promise.resolve({ rows: [] })
    ]);
    return {
      entries: (entryRows.rows || []).map(row => ({
        ...(row.data || {}),
        entryRevision: Number(row.revision || 0)
      })),
      companyTaxonomy: Array.isArray(taxonomyRows.rows?.[0]?.value)
        ? taxonomyRows.rows[0].value
        : [],
      jobs: (jobRows.rows || []).map(row => ({
        ...(row.data || {}),
        type: String(row.job_type || row.data?.type || ""),
        status: String(row.status || row.data?.status || ""),
        payload: row.payload || row.data?.payload || {},
        result: row.result ?? row.data?.result ?? null,
        version: Number(row.version || 0)
      }))
    };
  }

  async function commitPersonMaintenanceBatch({ entries = [], jobs = [] } = {}) {
    const entryChanges = normalizeEntryChanges(entries);
    const jobChanges = normalizeJobChanges(jobs);
    if (!entryChanges.ok) return entryChanges;
    if (!jobChanges.ok) return jobChanges;
    if (!entryChanges.value.length && !jobChanges.value.length) return Result.ok({ entries: 0, jobs: 0 });
    return withClient(client => withTransaction(client, async tx => {
      const entryConflict = await lockAndValidateEntries(tx, entryChanges.value);
      if (entryConflict) return entryConflict;
      const jobConflict = await lockAndValidateJobs(tx, jobChanges.value);
      if (jobConflict) return jobConflict;
      for (const change of entryChanges.value) await writeEntry(tx, change.entry);
      for (const change of jobChanges.value) await writeJobResult(tx, change);
      return Result.ok({ entries: entryChanges.value.length, jobs: jobChanges.value.length });
    }).catch(error => Result.fail(error)));
  }

  async function lockAndValidateEntries(tx, changes) {
    const ids = changes.map(change => change.entry.id).sort();
    for (const id of ids) await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`person-maintenance:${id}`]);
    if (!ids.length) return null;
    const locked = await tx.query(
      "SELECT id, entry_type, revision FROM wiki_entries WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE",
      [ids]
    );
    const actual = new Map((locked.rows || []).map(row => [String(row.id), row]));
    for (const change of changes) {
      const row = actual.get(change.entry.id);
      if (change.expectedRevision === null ? Boolean(row) : Number(row?.revision) !== change.expectedRevision) {
        return conflict("PERSON_MAINTENANCE_ENTRY_CONFLICT", change.entry.id, change.expectedRevision, row?.revision);
      }
      if (row && row.entry_type !== "人物") {
        return Result.fail("Person maintenance target changed type", {
          code: "PERSON_MAINTENANCE_ENTRY_TYPE_CONFLICT",
          entryId: change.entry.id,
          retryable: false
        });
      }
    }
    return null;
  }

  async function lockAndValidateJobs(tx, changes) {
    const ids = changes.map(change => change.job.id).sort();
    if (!ids.length) return null;
    const locked = await tx.query(`SELECT id, job_type, status, payload, result, version FROM wiki_jobs
      WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE`, [ids]);
    const actual = new Map((locked.rows || []).map(row => [String(row.id), row]));
    for (const change of changes) {
      const row = actual.get(change.job.id);
      const facts = Number(row?.result?.facts ?? 0);
      if (!row
        || Number(row.version) !== change.expectedVersion
        || row.job_type !== "person-ceo-enrichment"
        || row.status !== "completed"
        || row.payload?.source !== "bulk-ceo-enrichment"
        || facts !== change.expectedFacts) {
        return conflict("PERSON_MAINTENANCE_JOB_CONFLICT", change.job.id, change.expectedVersion, row?.version);
      }
    }
    return null;
  }

  async function writeEntry(tx, entry) {
    const record = { ...entry };
    delete record.entryRevision;
    const prepared = await prepareEntryForStorage(record);
    await upsertEntryWithClient(tx, prepared.entry);
    if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
  }

  async function writeJobResult(tx, change) {
    const result = await tx.query(`UPDATE wiki_jobs
      SET result=$3::jsonb,
          data=COALESCE(data, '{}'::jsonb) || jsonb_build_object(
            'result', $3::jsonb, 'updatedAt', $4::text, 'version', version+1
          ),
          updated_at=$4::timestamptz,
          version=version+1
      WHERE id=$1 AND version=$2
        AND job_type='person-ceo-enrichment'
        AND status='completed'
        AND payload->>'source'='bulk-ceo-enrichment'
      RETURNING id`, [
      change.job.id,
      change.expectedVersion,
      JSON.stringify(change.job.result || null),
      change.job.updatedAt || new Date().toISOString()
    ]);
    if (!result.rows?.length) throw Object.assign(new Error("Person maintenance job changed during commit"), {
      code: "PERSON_MAINTENANCE_JOB_CONFLICT"
    });
  }

  return { readPersonMaintenanceState, commitPersonMaintenanceBatch };
}

function normalizeEntryChanges(changes = []) {
  if (!Array.isArray(changes) || changes.length > MAX_BATCH_ENTRIES) {
    return Result.fail("Person maintenance entry batch is invalid or too large");
  }
  const value = [];
  const ids = new Set();
  for (const change of changes) {
    const entry = change?.entry;
    const expectedRevision = normalizeOptionalRevision(change?.expectedRevision);
    if (!entry?.id || entry.type !== "人物" || expectedRevision === undefined || ids.has(entry.id)) {
      return Result.fail("Person maintenance entry expectation is invalid", {
        code: "PERSON_MAINTENANCE_INPUT_INVALID",
        entryId: entry?.id || ""
      });
    }
    ids.add(entry.id);
    value.push({ entry, expectedRevision });
  }
  return Result.ok({ value });
}

function normalizeJobChanges(changes = []) {
  if (!Array.isArray(changes) || changes.length > MAX_BATCH_JOBS) {
    return Result.fail("Person maintenance job batch is invalid or too large");
  }
  const value = [];
  const ids = new Set();
  for (const change of changes) {
    const job = change?.job;
    const expectedVersion = Number(change?.expectedVersion);
    const expectedFacts = Number(change?.expectedFacts);
    if (!job?.id || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0
      || !Number.isFinite(expectedFacts) || ids.has(job.id)) {
      return Result.fail("Person maintenance job expectation is invalid", {
        code: "PERSON_MAINTENANCE_INPUT_INVALID",
        jobId: job?.id || ""
      });
    }
    ids.add(job.id);
    value.push({ job, expectedVersion, expectedFacts });
  }
  return Result.ok({ value });
}

function normalizeOptionalRevision(value) {
  if (value === null) return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : undefined;
}

function conflict(code, id, expected, actual) {
  return Result.fail("Person maintenance input changed", {
    code,
    targetId: id,
    expectedRevision: expected,
    actualRevision: actual === undefined ? null : Number(actual),
    retryable: true
  });
}

module.exports = {
  createPostgresPersonMaintenanceStore,
  MAX_BATCH_ENTRIES,
  MAX_BATCH_JOBS
};
