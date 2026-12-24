"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createIndustryDocumentWorkerService } = require("../industry-document/industry-document-worker-service.js");
const { createProspectusAcquisitionService } = require("../industry-prospectus/prospectus-acquisition-service.js");
const { createNoopProspectusStore } = require("../industry-prospectus/prospectus-store-port.js");
const { createProspectusWorkflowService } = require("../industry-prospectus/prospectus-workflow-service.js");
const { createIngestJobLifecycleService } = require("../ingest/job-lifecycle-service.js");
const { createPersistentJobStore } = require("../storage/jobs/job-store.js");
const { createPostgresWikiStoreApi } = require("../storage/postgres/wiki-store/postgres-wiki-store-api.js");
const {
  buildParsedProspectus,
  buildValidProspectusReport,
  buildValidResearchDossier
} = require("./helpers/industry-prospectus-fixtures.js");

test("industry document worker claims and completes a legacy Postgres Momenta job through the real service composition", async () => {
  const prospectusId = "prospectus_momenta_stable";
  const postgresJobs = createStatefulPostgresJobs({
    id: "job_momenta_vertical",
    type: "industry-prospectus-analysis",
    status: "queued",
    version: 0,
    payload: {
      prospectusId,
      companyName: "Momenta",
      filename: "2026062900058_c.pdf",
      sourceType: "upload",
      dataBase64: Buffer.from("%PDF-1.7 legacy Momenta").toString("base64")
    },
    startedAt: "2026-07-23T07:48:34.000Z",
    updatedAt: "2026-07-23T07:48:34.000Z"
  });
  const postgresWikiStore = createWikiStoreApi(postgresJobs);
  const persistentJobStore = createPersistentJobStore({
    postgresWikiStore,
    readState: async () => {
      throw new Error("vertical Postgres test must not read file state");
    },
    writeState: async () => {
      throw new Error("vertical Postgres test must not write file state");
    }
  });
  let sequence = 0;
  const lifecycle = createIngestJobLifecycleService({
    id: (prefix) => `${prefix}_vertical_${sequence++}`,
    appendAuditEvent: async () => {},
    jobStore: persistentJobStore
  });
  const archived = [];
  const store = createNoopProspectusStore();
  const workflow = createProspectusWorkflowService({
    acquisitionService: createProspectusAcquisitionService({
      storePdf: async ({ buffer, filename }) => {
        archived.push({ buffer: buffer.toString(), filename });
        return { path: "/archive/momenta.pdf", pdfRef: "/archive/momenta.pdf", stagedPath: "/archive/momenta.pdf" };
      }
    }),
    parserService: { parseProspectus: async () => buildParsedProspectus() },
    analysisService: {
      analyzeProspectus: async () => ({
        ok: true,
        report: buildValidProspectusReport(),
        researchDossier: buildValidResearchDossier(),
        externalSources: [],
        sources: []
      }),
      auditProspectusAnalysis: async () => ({
        ok: true,
        audit: { ok: true, findings: [], blockingFindings: [], checked: ["vertical"], limitations: [] }
      })
    },
    prospectusStore: store,
    draftStore: {
      writeIndustryAnalysisDraft: async ({ draft, source }) => ({ ok: true, draftId: draft.id, sourceId: source.id })
    },
    publishPort: {
      publishProspectusAnalysisDraft: async () => ({ ok: true, status: "published", entryId: "entry_momenta" })
    },
    workflowArtifactStore: createMemoryWorkflowArtifactStore(),
    now: () => "2026-07-23T08:00:00.000Z",
    id: (prefix) => `${prefix}_momenta`
  });
  const health = [];
  const worker = createIndustryDocumentWorkerService({
    lifecycle,
    persistentJobStore,
    loadRuntime: async () => ({
      paperWorkflowService: {},
      prospectusWorkflowService: workflow
    }),
    healthStore: { update: async (patch) => health.push(patch) },
    now: () => "2026-07-23T08:00:00.000Z"
  });

  await worker.poll();
  await waitFor(() => postgresJobs.current().status === "completed");

  assert.equal(postgresJobs.claimSnapshots.length, 1);
  assert.equal(postgresJobs.claimSnapshots[0].status, "running");
  assert.equal(postgresJobs.claimSnapshots[0].version, 1);
  assert.match(postgresJobs.claimSnapshots[0].leaseId, /^lease_vertical_/u);
  assert.equal(archived.length, 1);
  assert.equal(archived[0].filename, "2026062900058_c.pdf");
  assert.match(archived[0].buffer, /^%PDF-1\.7/u);
  assert.equal(postgresJobs.current().status, "completed");
  assert.equal(postgresJobs.current().outcome, "published");
  assert.equal((await store.readProspectusById(prospectusId)).finalEntryId, "entry_momenta");
  assert.equal(health.some((patch) => patch.lastClaimOutcome === "claimed"), true);
});

function createStatefulPostgresJobs(initialJob) {
  let job = structuredClone(initialJob);
  const claimSnapshots = [];
  const api = {
    readJobs: async () => [structuredClone(job)],
    readJobSummaries: async () => [structuredClone(job)],
    readRunnableJobs: async () => ["queued", "running"].includes(job.status) ? [structuredClone(job)] : [],
    readIngestJobSummaries: async () => [],
    cancelJobsByIds: async () => ({ ok: true, changed: 0 }),
    cleanupJobs: async () => ({ ok: true, removedJobs: 0, staleJobs: 0, resultRefs: [] }),
    writeJobs: async (jobs) => {
      if (jobs[0]?.id === job.id) job = { ...structuredClone(jobs[0]) };
      return { jobs };
    },
    findJob: async (jobId) => jobId === job.id ? structuredClone(job) : null,
    upsertJob: async (record) => {
      if (record.version !== undefined && Number(record.version) !== Number(job.version || 0)) {
        return { ...structuredClone(job), conflict: true };
      }
      job = { ...structuredClone(record), version: Number(job.version || 0) + 1 };
      return structuredClone(job);
    },
    finalizeJob: async (record) => {
      job = { ...structuredClone(record), version: Number(job.version || 0) + 1, leaseId: "", leaseExpiresAt: "" };
      return structuredClone(job);
    },
    claimJob: async (jobId, options) => {
      if (jobId !== job.id || job.status !== "queued" || Number(options.expectedVersion) !== Number(job.version || 0)) return null;
      job = {
        ...job,
        status: "running",
        version: Number(job.version || 0) + 1,
        leaseId: options.leaseId,
        leaseExpiresAt: new Date(Date.now() + options.leaseDurationMs).toISOString()
      };
      claimSnapshots.push(structuredClone(job));
      return structuredClone(job);
    },
    requeueJob: async () => null
  };
  return Object.assign(api, {
    claimSnapshots,
    current: () => structuredClone(job)
  });
}

function createWikiStoreApi(jobs) {
  const noopGroup = new Proxy({}, { get: () => async () => {} });
  return createPostgresWikiStoreApi({
    lifecycle: noopGroup,
    state: noopGroup,
    jobs,
    appState: noopGroup,
    directory: noopGroup,
    industryPapers: noopGroup,
    industryProspectuses: noopGroup,
    weeklyFinancing: noopGroup,
    entries: noopGroup,
    sources: noopGroup,
    drafts: noopGroup,
    commits: noopGroup,
    radar: noopGroup,
    usCompany: noopGroup,
    lint: noopGroup,
    versions: noopGroup,
    audit: noopGroup,
    syncState: async () => {},
    isEnabled: () => true
  });
}

function createMemoryWorkflowArtifactStore() {
  const artifacts = new Map();
  return {
    async writeArtifact({ taskId, stage, value }) {
      const key = `${taskId}:${stage}`;
      artifacts.set(key, structuredClone(value));
      return { version: 1, kind: "memory-prospectus-artifact", key, stage };
    },
    async readArtifact(reference) {
      return artifacts.has(reference.key) ? structuredClone(artifacts.get(reference.key)) : null;
    }
  };
}

async function waitFor(predicate, attempts = 50) {
  for (let index = 0; index < attempts; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail("timed out waiting for background job completion");
}
