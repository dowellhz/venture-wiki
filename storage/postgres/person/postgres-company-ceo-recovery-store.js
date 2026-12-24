"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { lockJobExecutionWithClient } = require("../jobs/postgres-job-execution-guard.js");
const {
  COMPANY_CEO_RECOVERY_JOB_TYPE,
  COMPANY_CEO_RECOVERY_VERSION
} = require("../../../company/company-ceo-recovery-job.js");

function createPostgresCompanyCeoRecoveryStore({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient
} = {}) {
  async function readRecoveryState({ job = {}, executionLease = null } = {}) {
    return withClient(client => withTransaction(client, async tx => {
      const execution = await validateExecution(tx, job, executionLease);
      if (!execution.ok) return execution;
      const receipt = parseReceipt(execution.checkpoint?.ceoRecoveryCommit, job.payload);
      if (receipt?.ok === false) return receipt;
      if (receipt) return Result.ok({ receipt: { ...receipt, recoveredFromReceipt: true } });
      const entry = await tx.query(
        "SELECT data, revision FROM wiki_entries WHERE id=$1 FOR SHARE",
        [job.payload.entryId]
      );
      const row = entry.rows?.[0];
      if (!row?.data || Number(row.revision) !== job.payload.entryRevision) return inputChanged();
      return Result.ok({
        company: { ...row.data, entryRevision: Number(row.revision) },
        persons: []
      });
    }).catch(error => Result.fail(error)));
  }

  async function readRecoveryPersons({ job = {}, executionLease = null, names = [] } = {}) {
    const titles = normalizeNames(names);
    if (titles.length !== (Array.isArray(names) ? new Set(names.map(name => String(name || "").trim()).filter(Boolean)).size : 0)) {
      return Result.fail("CEO 恢复姓名列表无效或超过上限", {
        code: "CEO_RECOVERY_NAMES_INVALID",
        retryable: false
      });
    }
    return withClient(client => withTransaction(client, async tx => {
      const execution = await validateExecution(tx, job, executionLease);
      if (!execution.ok) return execution;
      const receipt = parseReceipt(execution.checkpoint?.ceoRecoveryCommit, job.payload);
      if (receipt?.ok === false) return receipt;
      if (receipt) {
        return Result.fail("CEO 恢复已提交，禁止重新读取旧人物快照", {
          code: "CEO_RECOVERY_ALREADY_COMMITTED",
          retryable: false
        });
      }
      const company = await tx.query("SELECT revision FROM wiki_entries WHERE id=$1 FOR SHARE", [job.payload.entryId]);
      if (Number(company.rows?.[0]?.revision) !== job.payload.entryRevision) return inputChanged();
      if (!titles.length) return Result.ok({ persons: [] });
      const result = await tx.query(`SELECT data, revision FROM wiki_entries
        WHERE entry_type='人物' AND title=ANY($1::text[])
        ORDER BY id`, [titles]);
      return Result.ok({
        persons: (result.rows || []).map(row => ({ ...row.data, entryRevision: Number(row.revision) }))
      });
    }).catch(error => Result.fail(error)));
  }

  async function commitRecovery({
    job = {},
    executionLease = null,
    expectedEntryRevision,
    expectedPersons = [],
    company = {},
    persons = [],
    ceoNames = [],
    enrichmentJobs = []
  } = {}) {
    const titles = normalizeNames(ceoNames);
    const suppliedTitleCount = Array.isArray(ceoNames)
      ? new Set(ceoNames.map(name => String(name || "").trim()).filter(Boolean)).size
      : 0;
    const expected = normalizeExpectedPersons(expectedPersons);
    if (expectedEntryRevision !== job.payload?.entryRevision
      || company.id !== job.payload?.entryId
      || company.type !== "公司"
      || company.status !== "已发布"
      || titles.length !== suppliedTitleCount
      || expected === null) return inputChanged();
    return withClient(client => withTransaction(client, async (tx, { rollback }) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`company-ceo-recovery:${company.id}`]);
      const execution = await validateExecution(tx, job, executionLease);
      if (!execution.ok) return execution;
      const existingReceipt = parseReceipt(execution.checkpoint?.ceoRecoveryCommit, job.payload);
      if (existingReceipt?.ok === false) return existingReceipt;
      if (existingReceipt) return Result.ok({ receipt: { ...existingReceipt, recoveredFromReceipt: true } });
      const currentCompany = await tx.query(
        "SELECT data, revision FROM wiki_entries WHERE id=$1 FOR UPDATE",
        [company.id]
      );
      if (!currentCompany.rows?.[0]?.data
        || Number(currentCompany.rows[0].revision) !== expectedEntryRevision
        || currentCompany.rows[0].data.status !== "已发布") return inputChanged();
      const currentPeople = titles.length ? await tx.query(`SELECT id, revision FROM wiki_entries
        WHERE entry_type='人物' AND title=ANY($1::text[])
        ORDER BY id FOR UPDATE`, [titles]) : { rows: [] };
      const actual = (currentPeople.rows || []).map(row => ({ id: String(row.id), revision: Number(row.revision) }));
      if (!samePersonSnapshot(actual, expected)) return Result.fail("CEO 恢复人物快照已变化", {
        code: "CEO_RECOVERY_PERSON_CONFLICT",
        retryable: false
      });
      const uniquePersons = Array.from(new Map((persons || []).filter(person => person?.id)
        .map(person => [person.id, person])).values());
      const plannedJobs = validateEnrichmentJobs(enrichmentJobs, company.id, uniquePersons.map(person => person.id));
      if (!plannedJobs.ok) return plannedJobs;
      for (const person of uniquePersons) await writeEntry(tx, person);
      if (uniquePersons.length) await writeEntry(tx, company);
      for (const enrichmentJob of plannedJobs.jobs) {
        await tx.query(`INSERT INTO wiki_jobs(id,job_type,status,payload,checkpoint,version,data)
          VALUES($1,'person-ceo-enrichment','queued',$2::jsonb,'{}'::jsonb,1,$3::jsonb)
          ON CONFLICT(id) DO NOTHING`, [enrichmentJob.id, JSON.stringify(enrichmentJob.payload), JSON.stringify({
          id: enrichmentJob.id,
          type: "person-ceo-enrichment",
          status: "queued",
          payload: enrichmentJob.payload,
          version: 1
        })]);
        const persisted = (await tx.query(
          "SELECT job_type,payload=$2::jsonb AS same_payload FROM wiki_jobs WHERE id=$1",
          [enrichmentJob.id, JSON.stringify(enrichmentJob.payload)]
        )).rows?.[0];
        if (!persisted || persisted.job_type !== "person-ceo-enrichment"
          || persisted.same_payload !== true) {
          return rollback(Result.fail("CEO 恢复人物补全任务身份冲突", {
            code: "CEO_RECOVERY_ENRICHMENT_IDENTITY_CONFLICT",
            retryable: false
          }));
        }
      }
      const revisions = uniquePersons.length ? await tx.query(
        "SELECT id, revision FROM wiki_entries WHERE id=ANY($1::text[]) ORDER BY id",
        [uniquePersons.map(person => person.id)]
      ) : { rows: [] };
      const companyRevision = Number((await tx.query(
        "SELECT revision FROM wiki_entries WHERE id=$1",
        [company.id]
      )).rows?.[0]?.revision);
      const receipt = {
        version: COMPANY_CEO_RECOVERY_VERSION,
        entryId: company.id,
        inputEntryRevision: expectedEntryRevision,
        companyRevision,
        ceoNames: titles,
        personIds: uniquePersons.map(person => person.id),
        enrichmentJobIds: plannedJobs.jobs.map(enrichmentJob => enrichmentJob.id),
        personRevisions: Object.fromEntries((revisions.rows || []).map(row => [row.id, Number(row.revision)]))
      };
      const saved = await tx.query(`UPDATE wiki_jobs
        SET checkpoint=COALESCE(checkpoint, '{}'::jsonb) || jsonb_build_object('ceoRecoveryCommit', $3::jsonb),
            updated_at=clock_timestamp(), version=version+1,
            data=COALESCE(data, '{}'::jsonb) || jsonb_build_object('version', version+1)
        WHERE id=$1 AND lease_id=$2 AND status='running' AND lease_expires_at>clock_timestamp()
        RETURNING id`, [job.id, executionLease?.leaseId || "", JSON.stringify(receipt)]);
      if (!saved.rows?.length) return rollback(Result.fail("CEO 恢复任务租约在提交前失效", {
        code: "JOB_EXECUTION_LEASE_LOST",
        retryable: true
      }));
      const finalExecution = await lockJobExecutionWithClient(tx, executionLease);
      if (!finalExecution.ok) return rollback(finalExecution);
      return Result.ok({ receipt });
    }).catch(error => Result.fail(error)));
  }

  async function writeEntry(tx, entry) {
    const record = { ...entry };
    delete record.entryRevision;
    const prepared = await prepareEntryForStorage(record);
    await upsertEntryWithClient(tx, prepared.entry);
    if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
  }

  return { readRecoveryState, readRecoveryPersons, commitRecovery };
}

async function validateExecution(tx, job, executionLease) {
  if (!executionLease || executionLease.jobId !== job.id) return Result.fail("CEO 恢复任务租约缺失", {
    code: "JOB_EXECUTION_LEASE_LOST",
    retryable: true
  });
  const owned = await lockJobExecutionWithClient(tx, executionLease);
  if (!owned.ok) return owned;
  const result = await tx.query(
    "SELECT job_type, payload, checkpoint FROM wiki_jobs WHERE id=$1",
    [job.id]
  );
  const row = result.rows?.[0];
  if (!row || row.job_type !== COMPANY_CEO_RECOVERY_JOB_TYPE || !sameIdentity(row.payload, job.payload)) {
    return Result.fail("CEO 恢复任务身份已变化", {
      code: "CEO_RECOVERY_JOB_CHANGED",
      retryable: false
    });
  }
  return Result.ok({ checkpoint: row.checkpoint || {} });
}

function sameIdentity(stored = {}, supplied = {}) {
  return stored.ceoRecoveryVersion === COMPANY_CEO_RECOVERY_VERSION
    && supplied.ceoRecoveryVersion === COMPANY_CEO_RECOVERY_VERSION
    && stored.entryId === supplied.entryId
    && Number(stored.entryRevision) === Number(supplied.entryRevision);
}

function parseReceipt(value, payload = {}) {
  if (!value) return null;
  if (value.version !== COMPANY_CEO_RECOVERY_VERSION
    || value.entryId !== payload.entryId
    || Number(value.inputEntryRevision) !== Number(payload.entryRevision)
    || !Array.isArray(value.personIds)
    || !Array.isArray(value.ceoNames)
    || !Array.isArray(value.enrichmentJobIds)) {
    return Result.fail("CEO 恢复提交回执损坏", {
      code: "CEO_RECOVERY_RECEIPT_INVALID",
      retryable: false
    });
  }
  return value;
}

function normalizeNames(names = []) {
  return Array.from(new Set((Array.isArray(names) ? names : [])
    .map(name => String(name || "").trim()).filter(Boolean))).slice(0, 16);
}

function normalizeExpectedPersons(persons = []) {
  if (!Array.isArray(persons)) return null;
  const normalized = persons.map(person => ({ id: String(person?.id || "").trim(), revision: Number(person?.revision) }));
  if (normalized.some(person => !person.id || !Number.isSafeInteger(person.revision) || person.revision < 0)) return null;
  return normalized.sort((left, right) => left.id.localeCompare(right.id));
}

function samePersonSnapshot(actual, expected) {
  if (actual.length !== expected.length) return false;
  return actual.every((person, index) => person.id === expected[index].id && person.revision === expected[index].revision);
}

function validateEnrichmentJobs(jobs = [], companyId = "", personIds = []) {
  if (!Array.isArray(jobs)) return Result.fail("CEO 恢复人物补全任务无效", {
    code: "CEO_RECOVERY_ENRICHMENT_INVALID",
    retryable: false
  });
  const allowedPeople = new Set(personIds);
  const normalized = jobs.map(job => ({
    id: String(job?.id || "").trim(),
    type: String(job?.type || ""),
    payload: structuredClone(job?.payload || {})
  }));
  if (new Set(normalized.map(job => job.id)).size !== normalized.length || normalized.some(job => (
    !job.id
    || job.type !== "person-ceo-enrichment"
    || job.payload.companyId !== companyId
    || !allowedPeople.has(job.payload.personId)
  ))) return Result.fail("CEO 恢复人物补全任务与提交实体不一致", {
    code: "CEO_RECOVERY_ENRICHMENT_INVALID",
    retryable: false
  });
  return Result.ok({ jobs: normalized });
}

function inputChanged() {
  return Result.fail("CEO 恢复公司输入已变化", {
    code: "CEO_RECOVERY_INPUT_CHANGED",
    retryable: false
  });
}

module.exports = { createPostgresCompanyCeoRecoveryStore };
