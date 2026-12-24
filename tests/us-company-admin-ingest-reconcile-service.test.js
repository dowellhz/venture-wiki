"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  countChangedIngestCandidates,
  countChangedWorkflowCandidates,
  createUsCompanyAdminIngestReconcileService,
  isCandidatePublishedToUsCompany,
  normalizeCompletedIngestResult
} = require("../us-company/admin-ingest-reconcile-service.js");

function createFixture({ jobs = {}, entries = [], readJobs = true, entriesError = false } = {}) {
  const writes = [];
  const audits = [];
  const service = createUsCompanyAdminIngestReconcileService({
    readIngestJob: readJobs ? async (id) => {
      const value = jobs[id];
      if (value instanceof Error) throw value;
      return value;
    } : null,
    writeRadarState: async (radar) => writes.push(radar),
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    readGeneratedUsCompanyEntries: async () => {
      if (entriesError) throw new Error("entries down");
      return entries;
    }
  });
  return { service, writes, audits };
}

test("ingest reconcile helpers normalize results and compare candidate changes", () => {
  assert.deepEqual(normalizeCompletedIngestResult(null, "j1"), {
    ok: false, error: "", companyId: "", entryTitle: "", companyName: "", autoApproved: false, jobId: "j1"
  });
  assert.deepEqual(normalizeCompletedIngestResult({
    ok: 1, error: "", publishedUsCompanyId: "us1", companyName: "Acme", autoApproved: 1
  }, "j2"), {
    ok: true, error: "", companyId: "us1", entryTitle: "Acme", companyName: "Acme", autoApproved: true, jobId: "j2"
  });
  assert.equal(normalizeCompletedIngestResult({ usCompanyId: "us2", entryTitle: "Beta" }).companyId, "us2");
  assert.equal(isCandidatePublishedToUsCompany({}, ""), false);
  assert.equal(isCandidatePublishedToUsCompany({ usCompanyId: " us1 " }, "us1"), true);
  assert.equal(isCandidatePublishedToUsCompany({ id: "c1" }, "c1"), true);
  assert.equal(countChangedIngestCandidates(null, null), 0);
  assert.equal(countChangedIngestCandidates([{ id: "c1", ingestStatus: "running" }], [
    { id: "new", ingestStatus: "failed" },
    { id: "c1", ingestStatus: "failed" }
  ]), 1);
  assert.equal(countChangedWorkflowCandidates([{ id: "c1", automationDecision: null }], [{
    id: "c1",
    automationDecision: { action: "hold" }
  }]), 1);
});

test("ingest reconcile updates queued, completed, failed and stale jobs in one pass", async () => {
  const old = "2020-01-01T00:00:00.000Z";
  const fresh = new Date().toISOString();
  const fixture = createFixture({
    jobs: {
      queued: { status: "queued" },
      same: { status: "running" },
      complete: { status: "completed", completedAt: "2026-07-14", result: { ok: true, companyId: "us-complete", entryTitle: "Complete" } },
      fallback: { status: "completed", result: { ok: false, error: "missing result", companyName: "Fallback" } },
      broken: { status: "failed", error: "worker failed" },
      generated: { status: "failed" },
      error: new Error("read down")
    },
    entries: [
      { id: "us-fallback", title: "Fallback", type: "US公司", updatedAt: "2026-07-13" },
      { id: "us-generated", title: "Generated", type: "US公司" }
    ]
  });
  const radar = { candidates: [
    { id: "c-queued", ingestJobId: "queued", ingestStatus: "running", ingestError: "old" },
    { id: "c-same", ingestJobId: "same", ingestStatus: "running" },
    { id: "c-complete", nameEn: "Complete", ingestJobId: "complete", ingestStatus: "running", verificationIssues: ["官网待核验"] },
    { id: "c-fallback", nameEn: "Fallback", ingestJobId: "fallback", ingestStatus: "running" },
    { id: "c-broken", nameEn: "Unknown", ingestJobId: "broken", ingestStatus: "running" },
    { id: "c-generated", nameEn: "Generated", ingestJobId: "generated", ingestStatus: "running" },
    { id: "c-stale", ingestJobId: "missing", ingestStatus: "running", ingestStartedAt: old },
    { id: "c-fresh", ingestJobId: "error", ingestStatus: "running", ingestStartedAt: fresh },
    { id: "done", ingestJobId: "complete", ingestStatus: "completed" },
    { id: "blank", ingestJobId: " ", ingestStatus: "running" }
  ] };
  const next = await fixture.service.reconcileIngestJobs(radar);
  const byId = Object.fromEntries(next.candidates.map((candidate) => [candidate.id, candidate]));
  assert.equal(byId["c-queued"].ingestStatus, "queued");
  assert.equal(byId["c-same"].updatedAt, undefined);
  assert.equal(byId["c-complete"].publishedUsCompanyId, "us-complete");
  assert.deepEqual(byId["c-complete"].verificationIssues, ["官网待核验"]);
  assert.equal(byId["c-fallback"].publishedUsCompanyId, "us-fallback");
  assert.equal(byId["c-broken"].ingestError, "worker failed");
  assert.equal(byId["c-generated"].publishedUsCompanyId, "us-generated");
  assert.match(byId["c-stale"].ingestError, /超过 30 分钟/);
  assert.equal(byId["c-fresh"].updatedAt, undefined);
  assert.equal(fixture.writes.length, 1);
  assert.equal(fixture.audits.at(-1).type, "us_company.radar.ingest_reconcile");
});

test("ingest reconcile handles unavailable readers, empty targets and action summaries", async () => {
  let fixture = createFixture({ readJobs: false, entriesError: true });
  const radar = { candidates: null };
  assert.equal(await fixture.service.reconcileIngestJobs(radar), radar);
  assert.equal(fixture.writes.length, 0);

  fixture = createFixture();
  const unchanged = { candidates: [{ id: "c1", ingestStatus: "completed" }] };
  assert.equal(await fixture.service.reconcileIngestJobs(unchanged), unchanged);
  const result = await fixture.service.reconcileIngestJobsAction({}, async () => ({ ok: true }), async () => unchanged);
  assert.match(result.message, /没有需要同步/);
});

test("native reconcile links ready candidates by id and name", async () => {
  const fixture = createFixture({ entries: [
    { id: "same-id", title: "By Id", type: "US公司" },
    { id: "us-name", title: "Name Match", nameEn: "Name Match", type: "US公司", updatedAt: "2026-07-14" }
  ] });
  const radar = { candidates: [
    { id: "same-id", status: "auto_publish_ready" },
    { id: "candidate-name", nameEn: "Name Match", status: "auto_publish_ready", automationAppliedAt: "existing" },
    { id: "published", status: "auto_publish_ready", publishedUsCompanyId: "us-old" },
    { id: "other", status: "enriched" }
  ] };
  const next = await fixture.service.reconcileIngestJobs(radar);
  assert.equal(next.candidates[0].publishedUsCompanyId, "same-id");
  assert.equal(next.candidates[1].publishedUsCompanyId, "us-name");
  assert.equal(next.candidates[1].automationAppliedAt, "existing");
  assert.equal(fixture.audits[0].type, "us_company.radar.native_reconcile");
});

test("stale enrichment reset updates only timed-out running candidates", async () => {
  const fixture = createFixture();
  assert.deepEqual(await fixture.service.resetStaleRunningCandidates(), {});
  const fresh = new Date().toISOString();
  const beyondCorrectionBudget = new Date(Date.now() - 13 * 60 * 1000).toISOString();
  const withinCorrectionBudget = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const radar = { candidates: [
    { id: "stale", enrichmentStatus: "running", enrichmentStartedAt: "invalid" },
    { id: "fresh", enrichmentStatus: "running", enrichmentStartedAt: fresh },
    { id: "interrupted-correction", status: "enriched", enrichmentStatus: "running", enrichmentAttempts: 2, enrichmentStartedAt: beyondCorrectionBudget },
    { id: "active-correction", status: "evidence_pending", enrichmentStatus: "running", enrichmentStartedAt: withinCorrectionBudget },
    { id: "idle", enrichmentStatus: "pending", enrichmentStartedAt: "2020-01-01" },
    { id: "published", status: "published_new", enrichmentStatus: "failed", enrichmentError: "stale", publishedUsCompanyId: "us-1" },
    { id: "archived", status: "archived_low_confidence", enrichmentStatus: "running", enrichmentStartedAt: "invalid" },
    {
      id: "stale-native-publish",
      status: "auto_publish_ready",
      ingestStatus: "running",
      ingestAttempts: 1,
      ingestStartedAt: "2020-01-01",
      publishCheckpoint: { status: "running", completedSteps: ["source_collection"] }
    }
  ], config: { maxPublishAttempts: "2", publishRetryDelaySeconds: "1800" } };
  const next = await fixture.service.resetStaleRunningCandidates(radar);
  assert.equal(next.candidates[0].enrichmentStatus, "failed");
  assert.equal(next.candidates[1].enrichmentStatus, "running");
  assert.equal(next.candidates[2].enrichmentStatus, "failed");
  assert.match(next.candidates[2].enrichmentError, /时间预算/);
  assert.equal(next.candidates[2].status, "enrichment_pending");
  assert.equal(next.candidates[2].enrichmentAttempts, 1);
  assert.equal(next.candidates[3].enrichmentStatus, "running");
  assert.equal(next.candidates[4].enrichmentStatus, "pending");
  assert.equal(next.candidates[5].status, "published_new");
  assert.equal(next.candidates[5].enrichmentStatus, "succeeded");
  assert.equal(next.candidates[5].enrichmentError, "");
  assert.equal(next.candidates[6].status, "archived_low_confidence");
  assert.equal(next.candidates[6].enrichmentStatus, "running");
  assert.equal(next.candidates[7].ingestStatus, "failed");
  assert.equal(next.candidates[7].ingestAttempts, 1);
  assert.equal(next.candidates[7].publishCheckpoint.status, "failed");
  assert.equal(next.candidates[7].publishCheckpoint.completedSteps.includes("source_collection"), true);
  assert.equal(fixture.audits[0].type, "us_company.radar.reset_stuck");
  assert.equal(await fixture.service.resetStaleRunningCandidates({ candidates: [{ enrichmentStatus: "pending" }] }).then((value) => value.candidates[0].enrichmentStatus), "pending");
});

test("workflow reconcile restores historical decisions and linked terminal status", async () => {
  const fixture = createFixture();
  const decision = { action: "hold", passed: false, missing: ["至少 2 个融资字段"] };
  const radar = { candidates: [
    { id: "held", status: "enriched", automationDecision: null, decisions: [decision, null] },
    { id: "linked", status: "enriched", linkedEntryId: "us-1", matchStatus: "linked_existing" },
    { id: "stable", status: "discovered" }
  ] };

  const next = await fixture.service.reconcileCandidateWorkflowStates(radar);

  assert.equal(next.candidates[0].automationDecision, decision);
  assert.deepEqual(next.candidates[0].decisions, [decision]);
  assert.equal(next.candidates[1].status, "linked_existing");
  assert.equal(next.candidates[2].status, "discovered");
  assert.equal(fixture.writes.length, 1);
  assert.equal(fixture.audits[0].type, "us_company.radar.workflow_reconcile");
  assert.equal(fixture.audits[0].detail.changed, 2);
});
