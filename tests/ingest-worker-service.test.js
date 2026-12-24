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

test("content owner can reclaim an expired running Feishu meeting job", async () => {
  const job = {
    id: "job_feishu_meeting_prep_message_1",
    type: "meeting-prep",
    status: "running",
    payload: { channel: "飞书", originalMessageId: "message_1" }
  };
  let runnerResult = null;
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    claimServerOwnedFeishuJobs: true,
    loadRuntime: async () => ({
      resumeMeetingPrepJob: async () => ({ ok: true, resumed: true })
    })
  });
  const runner = worker.createRunner(job);
  assert.equal(typeof runner, "function");
  runnerResult = await runner({});
  assert.deepEqual(runnerResult, { ok: true, resumed: true });
});

test("legacy ingest worker still skips a running Feishu meeting job", () => {
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [] }
  });
  assert.equal(worker.createRunner({
    id: "job_feishu_meeting_prep_message_1",
    type: "meeting-prep",
    status: "running",
    payload: { channel: "飞书" }
  }), null);
});

test("ingest worker delegates an explicitly injected content capability runner", async () => {
  const calls = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [] },
    additionalJobRunner: (job) => job.type === "entry-presentation-generate"
      ? async (context) => {
          calls.push({ job, context });
          return { ok: true, artifactId: "ppt_1" };
        }
      : null
  });
  const job = {
    id: "job_ppt_1",
    type: "entry-presentation-generate",
    payload: { entryId: "entry_1" }
  };
  const context = { reportProgress() {} };
  assert.deepEqual(await worker.createRunner(job)(context), { ok: true, artifactId: "ppt_1" });
  assert.equal(calls[0].job, job);
  assert.equal(calls[0].context, context);
});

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

test("ingest worker service resumes an ingest job through the versioned approval boundary", async () => {
  const job = {
    id: "job_ingest_success",
    type: "ingest-materials",
    status: "queued",
    payload: {
      companyName: "Worker AI",
      uploader: "tester",
      sourceType: "US公司雷达"
    }
  };
  const ingested = [];
  const refreshed = [];
  const lifecycle = {
    activeCount: () => 0,
    cleanup: async () => ({ ok: true }),
    isAbortError: () => false,
    markForResume: async () => ({ ok: true }),
    resume: async (handlerFactory) => {
      const runner = handlerFactory(job);
      const result = await runner({
        signal: new AbortController().signal,
        reportProgress: () => {}
      });
      assert.equal(result.entryId, "entry_worker");
      return { ok: true, resumed: [job.id], staleJobs: [] };
    },
    signalWithTimeout: (signal) => ({ signal, clear: () => {} })
  };
  const worker = createIngestWorkerService({
    lifecycle,
    persistentJobStore: { readJobs: async () => [job] },
    loadEnvFile: async () => {},
    envFile: ".env",
    concurrency: 1,
    ingestService: {
      ingestMaterials: async (payload) => {
        ingested.push(payload);
        return { ok: true, entryId: "entry_worker", updatedExisting: false };
      }
    },
    personCeoEnrichmentService: {},
    materialVectorIndexer: {},
    indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) },
    runMaterialVectorIndexJob: async () => ({ ok: true }),
    postgresWikiStore: {},
    appendAuditEvent: async () => {},
    isUsCompanyRadarPayload: () => true,
    refreshRuntimeUsCompanyRadarConfig: async () => refreshed.push(true),
    log: () => {},
    reportError: () => {}
  });

  await worker.poll();

  assert.equal(refreshed.length, 1);
  assert.deepEqual(ingested, [{ ...job.payload, versionSource: "ingest_worker" }]);
});

test("ingest worker service skips server-owned running feishu jobs", () => {
  assert.equal(isServerOwnedRunningFeishuJob({
    id: "job_feishu_1",
    status: "running",
    payload: { channel: "飞书" }
  }), true);
  assert.equal(isServerOwnedRunningFeishuJob({
    id: "job_web_1",
    status: "running",
    payload: { channel: "网页" }
  }), false);
});

test("ingest worker service loads the heavy runtime only after a job is selected", async () => {
  const job = {
    id: "job_lazy_runtime",
    type: "ingest-materials",
    status: "queued",
    payload: { entryType: "公司", companyName: "Lazy AI" }
  };
  let runtimeLoads = 0;
  let ingests = 0;
  const lifecycle = minimalLifecycle();
  lifecycle.resume = async (handlerFactory) => {
    const runner = handlerFactory(job);
    await runner({ signal: new AbortController().signal, reportProgress: () => {} });
    return { ok: true, resumed: [job.id], staleJobs: [] };
  };
  const worker = createIngestWorkerService({
    lifecycle,
    persistentJobStore: { readRunnableJobs: async () => [job] },
    loadRuntime: async () => {
      runtimeLoads += 1;
      return {
        ingestService: {
          ingestMaterials: async () => {
            ingests += 1;
            return { ok: true };
          }
        },
        entryVersionApiService: { recordEntryVersionFromState: async () => {} },
        isUsCompanyRadarPayload: () => false,
        refreshRuntimeUsCompanyRadarConfig: async () => {}
      };
    },
    log: () => {},
    reportError: () => {}
  });

  assert.equal(runtimeLoads, 0);
  await worker.poll();
  await worker.poll();

  assert.equal(runtimeLoads, 1);
  assert.equal(ingests, 2);
});

test("ingest worker service keeps the heavy runtime unloaded while the queue is idle", async () => {
  let runtimeLoads = 0;
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readRunnableJobs: async () => [] },
    loadRuntime: async () => {
      runtimeLoads += 1;
      return {};
    },
    log: () => {},
    reportError: () => {}
  });

  await worker.poll();

  assert.equal(runtimeLoads, 0);
});

test("ingest worker service rejects invalid financing radar headline-name jobs before resume", async () => {
  const job = {
    id: "job_bad_radar",
    type: "ingest-materials",
    status: "running",
    payload: {
      origin: "financing_radar",
      entryName: "星凡智能完成新一轮超3亿",
      entryType: "公司"
    }
  };
  const progressEvents = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    ingestService: {
      ingestMaterials: async () => assert.fail("invalid financing radar job must not run ingest")
    },
    entryVersionApiService: { recordEntryVersionFromState: async () => {} },
    personCeoEnrichmentService: {},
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
    () => worker.createRunner(job)({ reportProgress: (event) => progressEvents.push(event) }),
    /融资新闻标题/
  );
  assert.equal(progressEvents[0].stage, "rejected");
});

test("ingest worker service runs conditional source vector cleanup jobs", async () => {
  const job = {
    id: "job_source_vector_cleanup_source_1",
    type: SOURCE_VECTOR_CLEANUP_JOB_TYPE,
    status: "queued",
    payload: { sourceId: "source_1" }
  };
  const calls = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    vectorStore: {
      deleteBySourceIdIfUnreferenced: async (sourceId) => {
        calls.push(sourceId);
        return { ok: true, deletedDocuments: 2 };
      }
    },
    log: () => {},
    reportError: () => {}
  });

  const result = await worker.createRunner(job)({ reportProgress: () => {} });

  assert.equal(result.ok, true);
  assert.equal(result.deletedDocuments, 2);
  assert.deepEqual(calls, ["source_1"]);
});

test("ingest worker service runs company profile remediation jobs", async () => {
  const job = {
    id: "job_company_remediation_1",
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    status: "queued",
    payload: {
      entryId: "entry_1",
      remediationPlan: { planId: "plan_1" },
      notBefore: ""
    }
  };
  const calls = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    companyProfileRemediationService: { remediateEntry: async () => ({ ok: true }) },
    companyProfileRemediationJobService: {
      runJob: async (payload) => {
        calls.push(payload);
        return { ok: true, status: "published" };
      }
    },
    log: () => {},
    reportError: () => {}
  });

  const result = await worker.createRunner(job)({ reportProgress: () => {} });

  assert.equal(result.status, "published");
  assert.equal(calls[0].job.id, job.id);
  assert.equal(calls[0].remediationService.remediateEntry instanceof Function, true);
  assert.equal(worker.jobPriority(job), 70);
});

test("ingest worker service runs industry research draft reaudit jobs", async () => {
  const job = {
    id: "job_industry_reaudit_1",
    type: INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE,
    status: "queued",
    payload: { draftId: "draft_industry", attempt: 1 }
  };
  const calls = [];
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [job] },
    industryResearchDraftReauditService: {
      runJob: async (payload) => {
        calls.push(payload);
        return { ok: true, status: "published", entryId: "entry_industry" };
      }
    },
    log: () => {},
    reportError: () => {}
  });

  const result = await worker.createRunner(job)({
    signal: new AbortController().signal,
    reportProgress: () => {}
  });

  assert.equal(result.status, "published");
  assert.equal(calls[0].job.id, job.id);
  assert.equal(worker.jobPriority(job), 70);
});

test("ingest worker service leaves future remediation jobs queued", () => {
  const worker = createIngestWorkerService({
    lifecycle: minimalLifecycle(),
    persistentJobStore: { readJobs: async () => [] },
    now: () => "2026-07-26T00:00:00.000Z",
    log: () => {},
    reportError: () => {}
  });
  const runner = worker.createRunner({
    id: "job_company_remediation_future",
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    status: "queued",
    payload: {
      entryId: "entry_1",
      notBefore: "2026-07-27T00:00:00.000Z"
    }
  });

  assert.equal(runner, null);
});
