/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const assert = require("node:assert/strict");

const test = require("node:test");

const {
  createIngestWorkerService,
  isServerOwnedRunningFeishuJob
} = require("../ingest/ingest-worker-service.js");

const { WIKI_LINT_JOB_TYPE } = require("../ingest/ingest-auto-lint-job.js");

const { ENTRY_SEARCH_INDEX_JOB_TYPE } = require("../entry/entry-search-index-job.js");

const { SOURCE_VECTOR_CLEANUP_JOB_TYPE } = require("../entry/source-vector-cleanup-job.js");

const {
  COMPANY_PROFILE_REMEDIATION_JOB_TYPE
} = require("../company/company-profile-remediation-job.js");

const {
  INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE
} = require("../report/industry-research-draft-reaudit-service.js");

const { getInvalidIngestWorkerJobReason } = require("../ingest/ingest-worker-job-guard.js");

function minimalLifecycle() {
  return {
    activeCount: () => 0,
    cleanup: async () => ({ ok: true }),
    isAbortError: () => false,
    markForResume: async () => ({ ok: true }),
    resume: async () => ({ ok: true, resumed: [], staleJobs: [] }),
    signalWithTimeout: (signal) => ({ signal, clear: () => {} })
  };
}

test("ingest worker service resolves schedulable job types from lightweight runnable jobs", async () => {
  const calls = [];
  const worker = createIngestWorkerService({
    lifecycle: {
      activeCount: () => 0,
      cleanup: async () => ({ ok: true }),
      isAbortError: () => false,
      markForResume: async () => ({ ok: true }),
      resume: async (_handlerFactory, options) => {
        calls.push(["resume", options.types]);
        return { ok: true, resumed: [], staleJobs: [] };
      },
      signalWithTimeout: (signal) => ({ signal, clear: () => {} })
    },
    persistentJobStore: {
      readRunnableJobs: async (options) => {
        calls.push(["readRunnableJobs", options]);
        return [{
          id: "job_ingest_active",
          type: "ingest-materials",
          status: "queued",
          payload: { entryType: "公司" }
        }];
      },
      readJobs: async () => {
        throw new Error("readJobs should not be used when readRunnableJobs is available");
      }
    },
    ingestService: {},
    entryVersionApiService: { recordEntryVersionFromState: async () => {} },
    personCeoEnrichmentService: {},
    materialVectorIndexer: {},
    indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) },
    runMaterialVectorIndexJob: async () => ({ ok: true }),
    postgresWikiStore: {},
    appendAuditEvent: async () => {},
    log: () => {},
    reportError: () => {}
  });

  await worker.poll();

  assert.equal(calls[0][0], "readRunnableJobs");
  assert.deepEqual(calls[0][1].statuses, ["queued", "running"]);
  assert.equal(calls[1][0], "resume");
  assert.ok(calls[1][1].includes("ingest-materials"));
});

test("ingest worker service retries heavy runtime initialization after a load failure", async () => {
  const job = {
    id: "job_runtime_retry",
    type: "ingest-materials",
    status: "queued",
    payload: { entryType: "公司", companyName: "Retry AI" }
  };
  let runtimeLoads = 0;
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readRunnableJobs: async () => [job] },
    loadRuntime: async () => {
      runtimeLoads += 1;
      if (runtimeLoads === 1) throw new Error("runtime unavailable");
      return {
        ingestService: { ingestMaterials: async () => ({ ok: true }) },
        entryVersionApiService: { recordEntryVersionFromState: async () => {} },
        isUsCompanyRadarPayload: () => false,
        refreshRuntimeUsCompanyRadarConfig: async () => {}
      };
    },
    log: () => {},
    reportError: () => {}
  });

  await assert.rejects(() => worker.createRunner(job)({ reportProgress: () => {} }), /runtime unavailable/);
  await worker.createRunner(job)({ reportProgress: () => {} });

  assert.equal(runtimeLoads, 2);
});

test("ingest worker service rejects invalid company CEO enrichment jobs before resume", async () => {
  const job = {
    id: "job_bad_person",
    type: "person-ceo-enrichment",
    status: "queued",
    payload: {
      source: "company-ceo-ingest",
      companyName: "星凡智能完成新一轮超3亿",
      personName: "应鹏飞"
    }
  };
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    ingestService: {},
    entryVersionApiService: { recordEntryVersionFromState: async () => {} },
    personCeoEnrichmentService: {
      enrichPersonFromJob: async () => assert.fail("invalid CEO enrichment job must not run")
    },
    materialVectorIndexer: {},
    indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) },
    runMaterialVectorIndexJob: async () => ({ ok: true }),
    postgresWikiStore: {},
    appendAuditEvent: async () => {},
    getInvalidJobResumeReason: getInvalidIngestWorkerJobReason,
    log: () => {},
    reportError: () => {}
  });

  await assert.rejects(
    () => worker.createRunner(job)({ reportProgress: () => {} }),
    /融资新闻标题/
  );
});

test("ingest worker service runs async wiki lint jobs", async () => {
  const job = {
    id: "job_wiki_lint_entry",
    type: WIKI_LINT_JOB_TYPE,
    status: "queued",
    payload: {
      actor: "入库后台",
      verifyActor: "入库后台复检",
      autoApply: true,
      entryId: "entry_async_lint",
      entryTitle: "异步清洗公司"
    }
  };
  const lintCalls = [];
  const progressEvents = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    ingestService: {},
    entryVersionApiService: { recordEntryVersionFromState: async () => {} },
    personCeoEnrichmentService: {},
    wikiLintService: {
      runLint: async (payload) => {
        lintCalls.push(payload);
        return {
          ok: true,
          health: { score: 100, open: lintCalls.length },
          summary: { autoApplySucceeded: lintCalls.length, autoApplyFailed: 0 }
        };
      }
    },
    materialVectorIndexer: {},
    indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) },
    runMaterialVectorIndexJob: async () => ({ ok: true }),
    postgresWikiStore: {},
    appendAuditEvent: async () => {},
    log: () => {},
    reportError: () => {}
  });

  const result = await worker.createRunner(job)({ reportProgress: (event) => progressEvents.push(event) });

  assert.equal(result.ok, true);
  assert.equal(lintCalls.length, 2);
  assert.deepEqual(lintCalls.map((item) => item.actor), ["入库后台", "入库后台复检"]);
  assert.deepEqual(lintCalls.map((item) => item.entryIds), [["entry_async_lint"], ["entry_async_lint"]]);
  assert.equal(progressEvents.at(-1).stage, "wiki-lint");
  assert.equal(progressEvents.at(-1).status, "success");
});

test("derived jobs do not inherit radar ingest priority and starve older vector work", () => {
  const nowMs = Date.parse("2026-07-21T07:30:00.000Z");
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readRunnableJobs: async () => [] },
    now: () => new Date(nowMs).toISOString(),
    log: () => {},
    reportError: () => {}
  });
  const vector = worker.jobPriority({
    id: "job_vector",
    type: "material-vector-index",
    status: "queued",
    payload: { jobOrigin: "financing_radar" }
  });
  const lint = worker.jobPriority({
    id: "job_lint",
    type: WIKI_LINT_JOB_TYPE,
    status: "queued",
    payload: { jobOrigin: "financing_radar" }
  });

  assert.equal(vector, 80);
  assert.equal(lint, 90);
  assert.ok(vector < lint);
});

test("overdue idle-only work receives a hard scheduling turn", () => {
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readRunnableJobs: async () => [] },
    now: () => "2026-07-31T12:00:00.000Z",
    log: () => {},
    reportError: () => {}
  });
  const manualIngest = worker.jobPriority({
    id: "job_manual",
    type: "ingest-materials",
    status: "queued",
    createdAt: "2026-07-31T11:59:00.000Z",
    payload: { origin: "manual" }
  });
  const overdueRemediation = worker.jobPriority({
    id: "job_remediation",
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    status: "queued",
    createdAt: "2026-07-31T10:00:00.000Z",
    payload: { entryId: "entry_1" }
  });

  assert.equal(manualIngest, 49);
  assert.equal(overdueRemediation, -100);
  assert.ok(overdueRemediation < manualIngest);
});

test("ingest worker service runs entry search indexing jobs", async () => {
  const job = {
    id: "job_entry_search_index_entry_1_hash",
    type: ENTRY_SEARCH_INDEX_JOB_TYPE,
    status: "queued",
    payload: { entryId: "entry_1", sourceHash: "hash" }
  };
  const calls = [];
  const completions = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) },
    entrySearchIndexService: {
      indexEntry: async (payload) => {
        calls.push(payload);
        return { ok: true, entryId: payload.entryId, method: "structured" };
      }
    },
    entrySearchIndexCompletionService: {
      afterIndex: async (payload) => {
        completions.push(payload);
        return { ok: true, skipped: true };
      }
    },
    log: () => {},
    reportError: () => {}
  });

  const result = await worker.createRunner(job)({
    signal: new AbortController().signal,
    reportProgress: () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(result.method, "structured");
  assert.equal(calls[0].entryId, "entry_1");
  assert.equal(completions[0].entryId, "entry_1");
});

test("ingest worker service leaves remediation jobs queued while profile write mode is disabled", () => {
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [] },
    isCompanyProfileRemediationEnabled: () => false,
    log: () => {},
    reportError: () => {}
  });
  const runner = worker.createRunner({
    id: "job_company_remediation_paused",
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    status: "queued",
    payload: {
      entryId: "entry_1",
      notBefore: ""
    }
  });

  assert.equal(runner, null);
});

test("ingest worker service dispatches CEO recovery only through its dedicated runtime", async () => {
  const job = {
    id: "job_company_ceo_recovery_fixture",
    type: "company-ceo-recovery",
    status: "queued",
    payload: { ceoRecoveryVersion: 1, entryId: "company", entryRevision: 7 }
  };
  let received;
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    companyCeoRecoveryJobService: {
      runJob: async payload => {
        received = payload;
        return { ok: true, status: "completed" };
      }
    },
    log: () => {},
    reportError: () => {}
  });
  const context = { executionLease: { jobId: job.id, leaseId: "lease" } };
  const result = await worker.createRunner(job)(context);
  assert.equal(result.ok, true);
  assert.equal(received.job, job);
  assert.equal(received.context, context);
  assert.equal(worker.jobPriority(job), 55);
});
