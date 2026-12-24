const assert = require("node:assert/strict");
const { mkdtemp, readFile, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("wiki jobs cleanup supports dry-run preview without deleting jobs", async () => {
  const { runWikiJobsCleanup } = await import("../scripts/cleanup-wiki-jobs.mjs");
  const calls = [];
  const store = mockStore(calls);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-cleanup-dry-run-"));

  const result = await runWikiJobsCleanup({
    dryRun: true,
    maxAgeDays: 14,
    maxCompleted: 500,
    staleRunningMinutes: 120,
    dataDir,
    auditFile: path.join(os.tmpdir(), "enterprise-wiki-missing-audit-dry-run.jsonl"),
    nowMs: Date.parse("2026-07-09T00:00:00.000Z"),
    store,
    cleanupStore: store,
    operationalCleanupStore: store,
    radarCleanupStore: mockRadarCleanupStore(calls),
    ...mockContentRetentionServices()
  });

  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(result.preview.jobs.terminal.jobs, 7);
  assert.equal(result.preview.jobs.staleRunning.jobs, 2);
  assert.equal(result.preview.jobs.heavyResults.jobs, 2);
  assert.equal(result.preview.jobs.orphanResults.files, 0);
  assert.equal(result.preview.audit.database.events, 5);
  assert.equal(result.preview.vector.documents, 4);
  assert.equal(result.preview.radar.usCompany.candidates, 2);
  assert.equal(result.preview.financingSources.scannedLive, 0);
  assert.equal(calls.cleanupJobs.length, 0);
  assert.equal(calls.radarCleanup.length, 0);
  assert.equal(calls.radarBudgetPreview.length, 1);
  assert.equal(calls.radarBudgetCleanup.length, 0);
  assert.equal(calls.sourceRetryPreview.length, 1);
  assert.equal(calls.sourceRetryCleanup.length, 0);
  assert.equal(calls.artifactPreview.length, 1);
  assert.equal(calls.artifactCleanup.length, 0);
  assert.equal(calls.executionReceiptPreview.length, 1);
  assert.equal(calls.executionReceiptCleanup.length, 0);
  assert.equal(calls.close, 0);
});

test("wiki jobs cleanup applies targeted store cleanup", async () => {
  const { runWikiJobsCleanup } = await import("../scripts/cleanup-wiki-jobs.mjs");
  const calls = [];
  const store = mockStore(calls);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-cleanup-apply-"));

  const result = await runWikiJobsCleanup({
    dryRun: false,
    maxAgeDays: 30,
    maxCompleted: 300,
    staleRunningMinutes: 60,
    dataDir,
    auditFile: path.join(os.tmpdir(), "enterprise-wiki-missing-audit-apply.jsonl"),
    nowMs: Date.parse("2026-07-09T00:00:00.000Z"),
    store,
    cleanupStore: store,
    operationalCleanupStore: store,
    radarCleanupStore: mockRadarCleanupStore(calls),
    ...mockContentRetentionServices(),
    jobResultStore: {
      deleteResult: async (resultRef) => {
        calls.deletedResultRefs = [...(calls.deletedResultRefs || []), resultRef];
        return { ok: true, resultRef };
      }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.cleanup.removedJobs, 3);
  assert.equal(result.cleanup.staleJobs, 1);
  assert.deepEqual(result.cleanup.deletedResultRefs, ["jobs/job_old.json"]);
  assert.equal(result.cleanup.heavyResults.trimmedJobs, 2);
  assert.deepEqual(result.cleanup.heavyResults.deletedResultRefs, ["jobs/heavy_1.json", "jobs/heavy_2.json"]);
  assert.equal(result.cleanup.orphanResults.files, 0);
  assert.equal(result.cleanup.audit.databaseEvents, 5);
  assert.equal(result.cleanup.vector.documents, 4);
  assert.equal(result.cleanup.radar.financing.runs, 1);
  assert.equal(result.cleanup.radar.usCompany.candidates, 2);
  assert.equal(calls.cleanupJobs.length, 1);
  assert.equal(calls.radarCleanup.length, 1);
  assert.equal(calls.radarBudgetCleanup.length, 1);
  assert.equal(result.cleanup.radarBudgets.retired, 2);
  assert.equal(result.cleanup.sourceRetryLedgers.retired, 3);
  assert.equal(calls.sourceRetryCleanup.length, 1);
  assert.equal(calls.artifactCleanup.length, 1);
  assert.equal(result.cleanup.taskArtifacts.deletedBytes, 10);
  assert.equal(calls.executionReceiptCleanup.length, 1);
  assert.equal(result.cleanup.executionReceipts.deleted, 4);
  assert.equal(result.cleanup.financingSources.quarantinedFiles, 0);
  assert.equal(calls.cleanupJobs[0].maxCompleted, 300);
  assert.equal(calls.cleanupJobs[0].maxAgeMs, 30 * 24 * 60 * 60 * 1000);
  assert.equal(calls.cleanupJobs[0].staleRunningMs, 60 * 60 * 1000);
  assert.equal(calls.cleanupJobs[0].nowMs, Date.parse("2026-07-09T00:00:00.000Z"));
});

test("wiki jobs cleanup rewrites audit jsonl with retention limits", async () => {
  const { runWikiJobsCleanup } = await import("../scripts/cleanup-wiki-jobs.mjs");
  const dir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-audit-cleanup-"));
  const auditFile = path.join(dir, "audit-log.jsonl");
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-cleanup-audit-"));
  await writeFile(auditFile, [
    JSON.stringify({ id: "old", type: "old", at: "2026-05-01T00:00:00.000Z" }),
    JSON.stringify({ id: "new1", type: "new", at: "2026-07-08T00:00:00.000Z" }),
    JSON.stringify({ id: "new2", type: "new", at: "2026-07-09T00:00:00.000Z" })
  ].join("\n") + "\n");
  const calls = [];
  const store = mockStore(calls);

  const result = await runWikiJobsCleanup({
    dryRun: false,
    auditFile,
    dataDir,
    auditMaxAgeDays: 30,
    auditMaxEvents: 2,
    nowMs: Date.parse("2026-07-09T00:00:00.000Z"),
    store,
    cleanupStore: store,
    operationalCleanupStore: store,
    radarCleanupStore: mockRadarCleanupStore(calls),
    ...mockContentRetentionServices()
  });

  const text = await readFile(auditFile, "utf8");
  assert.equal(result.cleanup.audit.file.removedEvents, 1);
  assert.doesNotMatch(text, /"old"/);
  assert.match(text, /"new1"/);
  assert.match(text, /"new2"/);
});

test("wiki jobs cleanup builds default financing source retention with fallback references", async () => {
  const { runWikiJobsCleanup } = await import("../scripts/cleanup-wiki-jobs.mjs");
  const calls = [];
  const store = mockStore(calls);
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-cleanup-financing-sources-"));
  const stateFile = path.join(dataDir, "state.json");
  const sourceRef = `financing-radar-sources/${"a".repeat(24)}-${"b".repeat(64)}.txt`;
  await writeFile(stateFile, JSON.stringify({ sourceTextRef: sourceRef }));

  const result = await runWikiJobsCleanup({
    dryRun: true,
    dataDir,
    stateFile,
    auditFile: path.join(dataDir, "audit-log.jsonl"),
    store,
    cleanupStore: store,
    operationalCleanupStore: store,
    radarCleanupStore: mockRadarCleanupStore(calls),
    ...mockContentRetentionServices(),
    financingSourceRetentionService: null,
    financingSourceReferenceStore: {
      readContentObjectReferences: async () => ({
        ok: true,
        references: [],
        referenceScope: "postgres-current-schema:financing-sources:authoritative-v1"
      })
    },
    contentObjectRetentionConfig: {
      enabled: true,
      minimumAgeMs: 86400000,
      quarantineAgeMs: 2 * 86400000,
      batchSize: 10,
      maxBytes: 1024,
      maxReferences: 100
    }
  });

  assert.equal(result.preview.financingSources.scannedReferences, 1);
  assert.match(result.preview.financingSources.referenceScope, /state-snapshot/);
});

function mockStore(calls) {
  calls.cleanupJobs = [];
  calls.radarCleanup = [];
  calls.close = 0;
  calls.artifactPreview = [];
  calls.artifactCleanup = [];
  calls.executionReceiptPreview = [];
  calls.executionReceiptCleanup = [];
  calls.radarBudgetPreview = [];
  calls.radarBudgetCleanup = [];
  calls.sourceRetryPreview = [];
  calls.sourceRetryCleanup = [];
  return {
    isEnabled: () => true,
    readTaskArtifactRetentionPreview: async options => { calls.artifactPreview.push(options); return { ok: true, eligibleBytes: 10 }; },
    cleanupTaskArtifacts: async options => { calls.artifactCleanup.push(options); return { ok: true, deletedBytes: 10 }; },
    readRadarExecutionReceiptRetentionPreview: async options => {
      calls.executionReceiptPreview.push(options);
      return { ok: true, eligible: 4 };
    },
    cleanupRadarExecutionReceipts: async options => {
      calls.executionReceiptCleanup.push(options);
      return { ok: true, deleted: 4 };
    },
    readRadarModelBudgetRetentionPreview: async options => {
      calls.radarBudgetPreview.push(options);
      return { ok: true, eligible: 2, retired: 0 };
    },
    runRadarModelBudgetRetention: async options => {
      calls.radarBudgetCleanup.push(options);
      return { ok: true, retired: 2 };
    },
    readManualEvidenceSourceRetryRetentionPreview: async options => {
      calls.sourceRetryPreview.push(options);
      return { ok: true, eligible: 3, retired: 0 };
    },
    runManualEvidenceSourceRetryRetention: async options => {
      calls.sourceRetryCleanup.push(options);
      return { ok: true, retired: 3 };
    },
    ensureSchema: async () => {
      calls.push(["ensureSchema"]);
    },
    readCleanupPreview: async () => ({
      terminal: { jobs: 7, data_bytes: "4096", max_data_bytes: 2048, result_refs: 1 },
      staleRunning: { jobs: 2 }
    }),
    readHeavyResultPreview: async () => ({ jobs: 2, result_bytes: "92000000" }),
    trimHeavyResults: async () => ["jobs/heavy_1.json", "jobs/heavy_2.json"],
    readReferencedJobResultRefs: async () => [],
    readAuditCleanupPreview: async () => ({ events: 5, detail_bytes: "1024" }),
    cleanupAuditEvents: async () => ({ events: 5 }),
    readVectorCleanupPreview: async () => ({ documents: 4, chunks: 12, bytes: "2048" }),
    cleanupVectorIndex: async () => ({ documents: 4, chunks: 12 }),
    cleanupJobs: async (options) => {
      calls.cleanupJobs.push(options);
      return { ok: true, removedJobs: 3, staleJobs: 1, resultRefs: ["jobs/job_old.json"] };
    },
    close: async () => {
      calls.close += 1;
    }
  };
}

function mockContentRetentionServices() {
  return {
    contentObjectRetentionService: {
      preview: async () => ({ scannedLive: 0, quarantinedFiles: 0 }),
      cleanup: async () => ({ scannedLive: 0, quarantinedFiles: 0 })
    },
    financingSourceRetentionService: {
      preview: async () => ({ scannedLive: 0, quarantinedFiles: 0 }),
      cleanup: async () => ({ scannedLive: 0, quarantinedFiles: 0 })
    }
  };
}

function mockRadarCleanupStore(calls) {
  return {
    readCleanupPreview: async (options) => {
      calls.radarPreview = [...(calls.radarPreview || []), options];
      return {
        financing: { candidates: 1, runs: 1 },
        usCompany: { candidates: 2, runs: 1 }
      };
    },
    cleanup: async (options) => {
      calls.radarCleanup.push(options);
      return {
        financing: { candidates: 1, runs: 1 },
        usCompany: { candidates: 2, runs: 1 }
      };
    }
  };
}
