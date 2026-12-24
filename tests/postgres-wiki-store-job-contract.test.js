"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPostgresWikiStoreApi } = require("../storage/postgres/wiki-store/postgres-wiki-store-api.js");
const {
  JOB_STORE_CAPABILITIES,
  assertJobStoreCapabilities
} = require("../storage/jobs/job-store-contract.js");

test("Postgres wiki store API exposes job lease capabilities", async () => {
  const noopGroup = new Proxy({}, { get: () => async () => {} });
  const claimJob = async () => ({ id: "job_claimed", status: "running" });
  const requeueJob = async () => ({ id: "job_claimed", status: "queued" });
  const jobs = new Proxy({ claimJob, requeueJob }, {
    get: (target, key) => target[key] || (async () => {})
  });
  const corpusFrontier = {
    readCorpusFrontierCursor: async () => ({ changedAt: "2026-10-06T00:00:00.000Z" }),
    writeCorpusFrontierCursor: async () => ({ ok: true }),
    readCorpusFrontierBatch: async () => ({ ok: true, changes: [] })
  };
  const api = createPostgresWikiStoreApi({
    lifecycle: noopGroup,
    state: noopGroup,
    jobs,
    appState: noopGroup,
    directory: noopGroup,
    industryPapers: noopGroup,
    industryProspectuses: noopGroup,
    weeklyFinancing: noopGroup,
    knowledgeOperations: { corpusFrontier },
    entries: noopGroup,
    sources: noopGroup,
    drafts: noopGroup,
    commits: noopGroup,
    personEnrichment: noopGroup,
    personMaintenance: noopGroup,
    personDuplicateReview: noopGroup,
    radar: noopGroup,
    usCompany: noopGroup,
    lint: noopGroup,
    versions: noopGroup,
    audit: noopGroup,
    syncState: async () => assert.fail("legacy implementation must never be exposed"),
    isEnabled: () => true
  });

  assert.equal(Object.hasOwn(api, "syncState"), false);
  assert.equal(typeof api.commitApprovedDraftState, "function");
  assert.equal(api.commitEntryRecords, undefined);
  assert.equal(api.writeEntryRecord, undefined);
  assert.equal(typeof api.readPersonEnrichmentState, "function");
  assert.equal(typeof api.readPersonEnrichmentCompanies, "function");
  assert.equal(typeof api.commitPersonEnrichmentEntries, "function");
  assert.equal(typeof api.readPersonMaintenanceState, "function");
  assert.equal(typeof api.commitPersonMaintenanceBatch, "function");
  assert.equal(typeof api.readPersonDuplicateReviewState, "function");
  assert.equal(typeof api.writePersonDuplicateReviewRun, "function");
  assert.equal(typeof api.resolvePersonDuplicateReviewItem, "function");
  assert.equal(api.claimJob, claimJob);
  assert.equal(api.requeueJob, requeueJob);
  assert.equal(api.readCorpusFrontierCursor, corpusFrontier.readCorpusFrontierCursor);
  assert.equal(api.writeCorpusFrontierCursor, corpusFrontier.writeCorpusFrontierCursor);
  assert.equal(api.readCorpusFrontierBatch, corpusFrontier.readCorpusFrontierBatch);
  assert.equal((await api.claimJob()).status, "running");
  assert.equal((await api.requeueJob()).status, "queued");
});

test("job store contract reports every missing public capability", () => {
  const incomplete = Object.fromEntries(JOB_STORE_CAPABILITIES
    .filter((method) => method !== "claimJob")
    .map((method) => [method, async () => {}]));

  assert.throws(
    () => assertJobStoreCapabilities(incomplete, { backend: "postgres" }),
    (error) => error.code === "JOB_STORE_CAPABILITY_MISSING"
      && error.backend === "postgres"
      && error.missingCapabilities.includes("claimJob")
  );
});


test("assembled Postgres store has no legacy whole-state write capability", async () => {
  const source = await require("node:fs/promises").readFile(
    require("node:path").join(__dirname, "../storage/postgres/postgres-wiki-store.js"),
    "utf8"
  );
  const { createPostgresWikiStore } = require("../storage/postgres/postgres-wiki-store.js");
  const store = createPostgresWikiStore({ databaseUrl: "" });
  try {
    assert.equal(store.isEnabled(), false);
    assert.equal(Object.hasOwn(store, "syncState"), false);
    for (const method of ["commitApprovedDraftState", "readPersonEnrichmentState", "readPersonEnrichmentCompanies", "commitPersonEnrichmentEntries", "readPersonMaintenanceState", "commitPersonMaintenanceBatch", "readPersonDuplicateReviewState", "writePersonDuplicateReviewRun", "resolvePersonDuplicateReviewItem", "claimJob", "requeueJob", "readState"]) {
      assert.equal(typeof store[method], "function", method);
    }
    assert.match(source, /upsertEntryWithClientRaw\(tx, value, \{ stableHash, dateOrNull \}\)/);
    assert.match(source, /createPostgresPersonMaintenanceStore\(\{[\s\S]*?upsertEntryWithClient,[\s\S]*?upsertIndustryReportWithClient[\s\S]*?\}\)/);
  } finally { await store.close(); }
});
