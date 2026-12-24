"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  COMPANY_CEO_RECOVERY_JOB_TYPE,
  buildCompanyCeoRecoveryJobId,
  createCompanyCeoRecoveryJobService,
  isCompanyCeoRecoveryJobDeferred
} = require("../company/company-ceo-recovery-job.js");

function job() {
  return {
    id: buildCompanyCeoRecoveryJobId("company", 7),
    type: COMPANY_CEO_RECOVERY_JOB_TYPE,
    payload: {
      ceoRecoveryVersion: 1,
      entryId: "company",
      entryRevision: 7,
      actor: "test",
      attempt: 1,
      retryLimit: 3,
      retryDeadline: "2099-01-01T00:00:00.000Z",
      notBefore: ""
    }
  };
}

test("CEO recovery job identity is stable per committed company revision", () => {
  assert.equal(buildCompanyCeoRecoveryJobId("company", 7), buildCompanyCeoRecoveryJobId("company", "7"));
  assert.notEqual(buildCompanyCeoRecoveryJobId("company", 7), buildCompanyCeoRecoveryJobId("company", 8));
});

test("CEO recovery enqueue preserves the committed revision and original failure", async () => {
  let requested;
  const service = createCompanyCeoRecoveryJobService({
    enqueuePersistedJob: async (id, value) => {
      requested = { id, value };
      return { ok: true, duplicate: false, job: value };
    }
  });
  const result = await service.enqueueForEntry({
    entry: { id: "company", type: "公司", status: "已发布", title: "甲公司" },
    entryRevision: 7,
    publicationJobId: "publication",
    initialFailure: { code: "MODEL_BUDGET_UNAVAILABLE", error: "budget unavailable", retryable: true }
  });
  assert.equal(result.ok, true);
  assert.equal(requested.id, buildCompanyCeoRecoveryJobId("company", 7));
  assert.equal(requested.value.payload.entryRevision, 7);
  assert.deepEqual(requested.value.payload.initialFailure, {
    code: "MODEL_BUDGET_UNAVAILABLE",
    error: "budget unavailable",
    retryable: true
  });
});

test("CEO recovery uses original budget context then conditionally commits people", async () => {
  const calls = [];
  const company = { id: "company", type: "公司", status: "已发布", title: "甲公司", peopleLinks: [] };
  const service = createCompanyCeoRecoveryJobService({
    readRecoveryState: async () => ({ ok: true, company, persons: [], companyTaxonomy: [] }),
    prepareBudget: async (_job, context) => ({ ok: true, context: { ...context, radarBusinessTaskId: "original" } }),
    extractCompanyCeoNames: async (_company, context) => {
      calls.push(["extract", context.radarBusinessTaskId]);
      return ["张三"];
    },
    ceoIngestService: {
      upsertCeoPersonsForCompany: (state, target, options) => {
        calls.push(["build", options.ceoNames]);
        const person = { id: "person", type: "人物", title: "张三" };
        state.entries.push(person);
        target.peopleLinks.push({ personEntryId: person.id });
        return { persons: [person] };
      }
    },
    syncPersonLinks: () => {},
    buildCeoEnrichmentJobs: ({ persons: targets }) => ({
      jobs: targets.map(person => ({
        id: "enrich-person",
        type: "person-ceo-enrichment",
        payload: { personId: person.id, companyId: "company" }
      }))
    }),
    commitRecovery: async payload => {
      calls.push(["commit", payload.expectedEntryRevision, payload.persons.map(item => item.id), payload.enrichmentJobs.map(item => item.id)]);
      return { ok: true, receipt: { personIds: ["person"], ceoNames: ["张三"], enrichmentJobIds: ["enrich-person"] } };
    }
  });
  const result = await service.runJob({ job: job(), context: { executionLease: { jobId: job().id, leaseId: "lease" } } });
  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    ["extract", "original"],
    ["build", ["张三"]],
    ["commit", 7, ["person"], ["enrich-person"]]
  ]);
  assert.deepEqual(result.enrichmentJobIds, ["enrich-person"]);
});

test("durable recovery receipt skips budget and model after a commit crash", async () => {
  let modelCalls = 0;
  const service = createCompanyCeoRecoveryJobService({
    readRecoveryState: async () => ({
      ok: true,
      receipt: { personIds: ["person"], ceoNames: ["张三"], enrichmentJobIds: ["enrich-person"], recoveredFromReceipt: true }
    }),
    prepareBudget: async () => { modelCalls += 1; },
    extractCompanyCeoNames: async () => { modelCalls += 1; },
    commitRecovery: async () => assert.fail("receipt replay must not commit again")
  });
  const result = await service.runJob({ job: job(), context: {} });
  assert.equal(result.ok, true);
  assert.equal(result.recoveredFromReceipt, true);
  assert.equal(modelCalls, 0);
  assert.deepEqual(result.enrichmentJobIds, ["enrich-person"]);
});

test("failed conditional commit cannot report recovery completion", async () => {
  const service = createCompanyCeoRecoveryJobService({
    readRecoveryState: async () => ({ ok: true, company: { id: "company", type: "公司", status: "已发布" }, persons: [] }),
    prepareBudget: async (_job, context) => ({ ok: true, context }),
    extractCompanyCeoNames: async () => ["张三"],
    ceoIngestService: { upsertCeoPersonsForCompany: () => ({ persons: [{ id: "person" }] }) },
    syncPersonLinks: () => {},
    commitRecovery: async () => ({ ok: false, code: "CEO_RECOVERY_INPUT_CHANGED", error: "changed", retryable: false })
  });
  const result = await service.runJob({ job: job(), context: {} });
  assert.equal(result.code, "CEO_RECOVERY_INPUT_CHANGED");
});

test("CEO recovery validates published input before queueing", async () => {
  const service = createCompanyCeoRecoveryJobService({ enqueuePersistedJob: async () => assert.fail("invalid input") });
  for (const entry of [
    { id: "company", type: "公司", status: "草稿" },
    { id: "person", type: "人物", status: "已发布" }
  ]) {
    const result = await service.enqueueForEntry({ entry, entryRevision: 1 });
    assert.equal(result.code, "CEO_RECOVERY_INPUT_INVALID");
    assert.equal(result.retryable, false);
  }
});

test("transient CEO recovery failure schedules a bounded persistent retry on the original input", async () => {
  let queued;
  const service = createCompanyCeoRecoveryJobService({
    readRecoveryState: async () => ({
      ok: true,
      company: { id: "company", type: "公司", status: "已发布" }
    }),
    prepareBudget: async () => ({
      ok: false,
      code: "RADAR_MODEL_BUDGET_UNAVAILABLE",
      error: "temporary",
      retryable: true
    }),
    commitRecovery: async () => assert.fail("budget failure must stop before commit"),
    enqueuePersistedJob: async (id, value) => {
      queued = { id, value };
      return { ok: true };
    },
    now: () => "2026-09-30T00:00:00.000Z",
    retryDelayMs: 60000
  });
  const result = await service.runJob({
    job: job(),
    context: { executionLease: { jobId: job().id, leaseId: "lease" } }
  });
  assert.equal(result.status, "retry_enqueued");
  assert.equal(result.attempt, 2);
  assert.equal(queued.value.payload.entryRevision, 7);
  assert.equal(queued.value.payload.attempt, 2);
  assert.equal(queued.value.payload.notBefore, "2026-09-30T00:01:00.000Z");
  assert.equal(isCompanyCeoRecoveryJobDeferred(queued.value, Date.parse("2026-09-30T00:00:59.000Z")), true);
  assert.equal(isCompanyCeoRecoveryJobDeferred(queued.value, Date.parse("2026-09-30T00:01:00.000Z")), false);
});

test("CEO recovery retry exhaustion stops without creating another task", async () => {
  let queues = 0;
  const exhausted = job();
  exhausted.payload.attempt = 3;
  const service = createCompanyCeoRecoveryJobService({
    readRecoveryState: async () => ({ ok: true, company: { id: "company", type: "公司", status: "已发布" } }),
    prepareBudget: async () => ({ ok: false, error: "temporary", retryable: true }),
    commitRecovery: async () => assert.fail("must not commit"),
    enqueuePersistedJob: async () => { queues += 1; },
    now: () => "2026-09-30T00:00:00.000Z"
  });
  const result = await service.runJob({ job: exhausted, context: {} });
  assert.equal(result.code, "CEO_RECOVERY_RETRY_EXHAUSTED");
  assert.equal(result.retryable, false);
  assert.equal(queues, 0);
});

test("durable commit receipt completes even after the retry deadline", async () => {
  const expired = job();
  expired.payload.retryDeadline = "2026-09-29T00:00:00.000Z";
  const service = createCompanyCeoRecoveryJobService({
    readRecoveryState: async () => ({
      ok: true,
      receipt: {
        personIds: ["person"],
        ceoNames: ["张三"],
        enrichmentJobIds: ["enrich-person"],
        recoveredFromReceipt: true
      }
    }),
    commitRecovery: async () => assert.fail("receipt must finish before deadline checks"),
    now: () => "2026-09-30T00:00:00.000Z"
  });
  const result = await service.runJob({ job: expired, context: {} });
  assert.equal(result.ok, true);
  assert.equal(result.recoveredFromReceipt, true);
});
