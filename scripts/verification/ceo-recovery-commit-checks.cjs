"use strict";

const assert = require("node:assert/strict");
const {
  createPostgresCompanyCeoRecoveryStore
} = require("../../storage/postgres/person/postgres-company-ceo-recovery-store.js");
const { upsertEntryWithClient } = require("../../storage/postgres/postgres-entry-write-store.js");
const { dateOrNull, stableHash } = require("../../storage/postgres/postgres-wiki-utils.js");

async function verifyCeoRecoveryCommit({ pool, query }) {
  const schema = (await query("SELECT current_schema() AS name")).rows[0]?.name;
  assert.match(schema || "", /^rag_recovery_check_\d+$/);
  const withClient = async run => {
    const client = await pool.connect();
    try { return await run(client); } finally { client.release(); }
  };
  const store = createPostgresCompanyCeoRecoveryStore({
    withClient,
    prepareEntryForStorage: async entry => ({ entry }),
    upsertEntryWithClient: (client, entry) => upsertEntryWithClient(client, entry, { stableHash, dateOrNull }),
    upsertIndustryReportWithClient: async () => {}
  });
  const entryId = "ceo-commit-company";
  const personId = "ceo-commit-person";
  const jobId = "ceo-commit-job";
  const payload = { ceoRecoveryVersion: 1, entryId, entryRevision: 1 };
  const company = { id: entryId, type: "公司", status: "已发布", title: "事务恢复公司", peopleLinks: [] };
  const person = {
    id: personId,
    type: "人物",
    status: "已发布",
    title: "张三",
    personProfile: { currentCompanies: [company.title], companyRelations: [] }
  };
  await query(`INSERT INTO wiki_entries(id,title,entry_type,status,data,revision)
    VALUES($1,$2,'公司','已发布',$3,1),($4,$5,'人物','已发布',$6,1)`,
  [entryId, company.title, JSON.stringify(company), personId, person.title, JSON.stringify(person)]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,checkpoint,version,lease_id,lease_expires_at,data)
    VALUES($1,'company-ceo-recovery','running',$2,'{}',1,'commit-lease-1',clock_timestamp()+interval '5 minutes',$3)`,
  [jobId, JSON.stringify(payload), JSON.stringify({ id: jobId, type: "company-ceo-recovery", payload })]);
  const job = { id: jobId, type: "company-ceo-recovery", payload };
  const lease = { jobId, leaseId: "commit-lease-1" };
  const opened = await store.readRecoveryState({ job, executionLease: lease });
  assert.equal(opened.ok, true, opened.error);
  assert.equal(opened.company.entryRevision, 1);
  const people = await store.readRecoveryPersons({ job, executionLease: lease, names: ["张三"] });
  assert.equal(people.ok, true, people.error);
  assert.equal(people.persons[0].entryRevision, 1);
  const nextCompany = { ...company, peopleLinks: [{ personEntryId: personId, name: "张三", role: "CEO" }] };
  const nextPerson = {
    ...person,
    summary: "张三现任事务恢复公司 CEO。",
    personProfile: {
      ...person.personProfile,
      companyRelations: [{ companyEntryId: entryId, companyName: company.title, role: "CEO" }]
    }
  };
  const committed = await store.commitRecovery({
    job,
    executionLease: lease,
    expectedEntryRevision: 1,
    expectedPersons: [{ id: personId, revision: 1 }],
    company: nextCompany,
    persons: [nextPerson],
    ceoNames: ["张三"],
    enrichmentJobs: [{
      id: "job_ceo_commit_person_enrichment",
      type: "person-ceo-enrichment",
      payload: { personId, companyId: entryId, mode: "ceo_profile_refresh" }
    }]
  });
  assert.equal(committed.ok, true, committed.error);
  assert.deepEqual(committed.receipt.personIds, [personId]);
  assert.deepEqual(committed.receipt.enrichmentJobIds, ["job_ceo_commit_person_enrichment"]);
  const rows = await query("SELECT id,revision,data FROM wiki_entries WHERE id=ANY($1::text[]) ORDER BY id", [[entryId, personId]]);
  assert.deepEqual(rows.rows.map(row => [row.id, Number(row.revision)]), [[entryId, 2], [personId, 2]]);
  assert.equal(rows.rows.find(row => row.id === entryId).data.peopleLinks[0].personEntryId, personId);
  const checkpoint = (await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [jobId])).rows[0].checkpoint;
  assert.equal(checkpoint.ceoRecoveryCommit.inputEntryRevision, 1);
  const enrichment = (await query("SELECT job_type,status,payload FROM wiki_jobs WHERE id=$1",
    ["job_ceo_commit_person_enrichment"])).rows[0];
  assert.equal(enrichment.job_type, "person-ceo-enrichment");
  assert.equal(enrichment.status, "queued");
  assert.equal(enrichment.payload.personId, personId);

  await query("UPDATE wiki_jobs SET lease_id='commit-lease-2',lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id=$1", [jobId]);
  const replay = await store.readRecoveryState({
    job,
    executionLease: { jobId, leaseId: "commit-lease-2" }
  });
  assert.equal(replay.ok, true, replay.error);
  assert.equal(replay.receipt.recoveredFromReceipt, true);
  assert.deepEqual(replay.receipt.personIds, [personId]);
  const stale = await store.readRecoveryState({ job, executionLease: lease });
  assert.equal(stale.code, "JOB_EXECUTION_LEASE_LOST");

  const conflictCompanyId = "ceo-conflict-company";
  const conflictJobId = "ceo-conflict-job";
  const conflictPayload = { ceoRecoveryVersion: 1, entryId: conflictCompanyId, entryRevision: 1 };
  const conflictCompany = { id: conflictCompanyId, type: "公司", status: "已发布", title: "冲突恢复公司" };
  await query("INSERT INTO wiki_entries(id,title,entry_type,status,data,revision) VALUES($1,$2,'公司','已发布',$3,1)",
    [conflictCompanyId, conflictCompany.title, JSON.stringify(conflictCompany)]);
  await query(`INSERT INTO wiki_jobs(id,job_type,status,payload,checkpoint,version,lease_id,lease_expires_at,data)
    VALUES($1,'company-ceo-recovery','running',$2,'{}',1,'conflict-lease',clock_timestamp()+interval '5 minutes',$3)`,
  [conflictJobId, JSON.stringify(conflictPayload), JSON.stringify({ id: conflictJobId, type: "company-ceo-recovery", payload: conflictPayload })]);
  await query("UPDATE wiki_entries SET revision=revision+1 WHERE id=$1", [personId]);
  const conflict = await store.commitRecovery({
    job: { id: conflictJobId, type: "company-ceo-recovery", payload: conflictPayload },
    executionLease: { jobId: conflictJobId, leaseId: "conflict-lease" },
    expectedEntryRevision: 1,
    expectedPersons: [{ id: personId, revision: 2 }],
    company: conflictCompany,
    persons: [{ ...nextPerson, summary: "不应写入" }],
    ceoNames: ["张三"]
  });
  assert.equal(conflict.code, "CEO_RECOVERY_PERSON_CONFLICT");
  assert.equal((await query("SELECT revision FROM wiki_entries WHERE id=$1", [conflictCompanyId])).rows[0].revision, "1");
  assert.equal((await query("SELECT checkpoint FROM wiki_jobs WHERE id=$1", [conflictJobId])).rows[0].checkpoint.ceoRecoveryCommit, undefined);
}

module.exports = { verifyCeoRecoveryCommit };
