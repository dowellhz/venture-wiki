"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE,
  createCompanyDirectoryClassificationJobService,
  isCompanyDirectoryClassificationJobDeferred
} = require("../company/company-directory-classification-job.js");
const {
  getCompanyDirectoryClassificationSignature,
  getCompanyDirectoryTaxonomySignature
} = require("../shared/company-investment-category-matcher.js");

test("company directory classification failure enqueues a deterministic persisted retry", async () => {
  const queued = [];
  const service = createCompanyDirectoryClassificationJobService({
    enqueuePersistedJob: async (id, job) => {
      queued.push({ id, job });
      return { ok: true, status: "queued" };
    }
  });

  const first = await service.enqueueForEntry({
    entry: { id: "company_1", type: "公司", title: "测试公司", summary: "企业软件服务" }
  });
  const second = await service.enqueueForEntry({
    entry: { id: "company_1", type: "公司", title: "测试公司", summary: "企业软件服务" }
  });

  assert.equal(first.ok, true);
  assert.equal(first.jobId, second.jobId);
  assert.equal(queued[0].job.type, COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE);
  assert.equal(queued[0].job.payload.attempt, 1);
});

test("company directory classification jobs skip disposable smoke fixtures", async () => {
  let queued = 0;
  const entry = {
    id: "entry_smoke_classification",
    type: "公司",
    title: "Smoke Fixture classification",
    tags: ["公司", "smoke-fixture"]
  };
  const service = createCompanyDirectoryClassificationJobService({
    enqueuePersistedJob: async () => { queued += 1; return { ok: true }; },
    readEntry: async () => entry
  });

  const enqueue = await service.enqueueForEntry({ entry });
  const run = await service.runJob({ job: { payload: { entryId: entry.id } } });

  assert.equal(enqueue.reason, "transient_entry");
  assert.equal(run.reason, "transient_entry");
  assert.equal(queued, 0);
});

test("company directory classification job persists a successful AI result", async () => {
  const persisted = [];
  const entry = { id: "company_1", type: "公司", title: "测试公司", summary: "SaaS 服务" };
  const service = createCompanyDirectoryClassificationJobService({
    readEntry: async () => entry,
    readTaxonomy: async () => [{ level1: "企业服务", level2: ["SaaS"] }],
    classifyCompanyDirectory: async () => ({
      method: "ai",
      categories: [{ level1: "企业服务", level2: "SaaS", confidence: 0.9 }]
    }),
    persistClassification: async (payload) => {
      persisted.push(payload);
      return { ok: true, status: "persisted" };
    }
  });

  const result = await service.runJob({
    job: {
      id: "job_1",
      type: COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE,
      payload: { entryId: entry.id }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].entry, entry);
});

test("company directory classification job schedules bounded delayed retries", async () => {
  const queued = [];
  const entry = { id: "company_1", type: "公司", title: "测试公司", summary: "待分类" };
  const service = createCompanyDirectoryClassificationJobService({
    readEntry: async () => entry,
    readTaxonomy: async () => [],
    classifyCompanyDirectory: async () => null,
    enqueuePersistedJob: async (id, job) => {
      queued.push({ id, job });
      return { ok: true };
    },
    maxAttempts: 2,
    retryDelayMs: 60_000,
    now: () => "2026-07-27T08:00:00.000Z"
  });
  const job = {
    id: "job_1",
    type: COMPANY_DIRECTORY_CLASSIFICATION_JOB_TYPE,
    payload: { entryId: entry.id, attempt: 1 }
  };

  const retry = await service.runJob({ job });
  const exhausted = await service.runJob({
    job: { ...job, id: queued[0].id, payload: queued[0].job.payload }
  });

  assert.equal(retry.status, "retry_enqueued");
  assert.equal(queued[0].job.payload.notBefore, "2026-07-27T08:01:00.000Z");
  assert.equal(exhausted.status, "retry_exhausted");
  assert.equal(queued.length, 1);
  assert.equal(isCompanyDirectoryClassificationJobDeferred(queued[0].job, Date.parse("2026-07-27T08:00:30.000Z")), true);
});

test("company directory classification reconciliation cycles get fresh deterministic job ids", async () => {
  const queued = [];
  const service = createCompanyDirectoryClassificationJobService({
    enqueuePersistedJob: async (id, job) => {
      queued.push({ id, job });
      return { ok: true, status: "queued" };
    }
  });
  const entry = { id: "company_cycle", type: "公司", title: "巡检公司", summary: "企业软件服务" };

  const first = await service.enqueueForEntry({ entry, cycleKey: "2026-07-29" });
  const duplicate = await service.enqueueForEntry({ entry, cycleKey: "2026-07-29" });
  const nextCycle = await service.enqueueForEntry({ entry, cycleKey: "2026-07-30" });

  assert.equal(first.jobId, duplicate.jobId);
  assert.notEqual(first.jobId, nextCycle.jobId);
  assert.equal(queued[0].job.payload.reconcileCycle, "2026-07-29");
  assert.equal(queued[2].job.payload.reconcileCycle, "2026-07-30");
});

test("exhausted classification restores a matching durable model checkpoint without another model call", async () => {
  const entry = { id: "company_recovery", type: "公司", title: "恢复公司", summary: "企业软件服务", entryRevision: 7 };
  const taxonomy = [{ level1: "企业服务", level2: ["SaaS"] }];
  const classification = {
    version: 1,
    method: "ai",
    model: "model",
    classifiedAt: "2026-10-01T00:00:00.000Z",
    sourceSignature: getCompanyDirectoryClassificationSignature(entry),
    taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy),
    categories: [{ level1: "企业服务", level2: "SaaS", confidence: 0.92, reason: "主营企业软件" }]
  };
  let modelCalls = 0;
  let persisted;
  const service = createCompanyDirectoryClassificationJobService({
    readTaxonomy: async () => taxonomy,
    enqueueClassificationJob: async () => ({
      ok: true,
      allowed: false,
      status: "retry_exhausted",
      job: {
        id: "classification_head",
        checkpoint: { companyDirectoryClassification: { artifactsByStage: { classified: { classification } } } }
      }
    }),
    classifyCompanyDirectory: async () => { modelCalls += 1; },
    persistClassification: async (payload) => { persisted = payload; return { ok: true, versionId: "version_8" }; }
  });

  const result = await service.enqueueForEntry({ entry });

  assert.equal(result.ok, true);
  assert.equal(result.status, "checkpoint_recovered");
  assert.equal(result.sourceJobId, "classification_head");
  assert.equal(persisted.entry, entry);
  assert.equal(persisted.classification, classification);
  assert.deepEqual(persisted.taxonomy, taxonomy);
  assert.equal(modelCalls, 0);
});

test("exhausted classification does not reuse a checkpoint after taxonomy changes", async () => {
  const entry = { id: "company_stale", type: "公司", title: "过期公司", summary: "企业软件服务" };
  const taxonomy = [{ level1: "企业服务", level2: ["SaaS", "DevTools"] }];
  let writes = 0;
  const service = createCompanyDirectoryClassificationJobService({
    readTaxonomy: async () => taxonomy,
    enqueueClassificationJob: async () => ({
      ok: true,
      allowed: false,
      status: "retry_exhausted",
      job: {
        id: "classification_stale",
        checkpoint: { companyDirectoryClassification: { artifactsByStage: { classified: { classification: {
          method: "ai",
          sourceSignature: getCompanyDirectoryClassificationSignature(entry),
          taxonomySignature: "old-taxonomy",
          categories: [{ level1: "企业服务", level2: "SaaS", confidence: 0.9 }]
        } } } } }
      }
    }),
    persistClassification: async () => { writes += 1; return { ok: true }; }
  });

  const result = await service.enqueueForEntry({ entry });

  assert.equal(result.status, "retry_exhausted");
  assert.equal(writes, 0);
});
