"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintFactAuditJobService, WIKI_LINT_FACT_AUDIT_JOB_TYPE } = require("../quality/wiki-lint-fact-audit-job.js");
const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");

function fixture() {
  let persistedCheckpoint = {};
  const snapshot = { entry: { id: "e", type: "公司", status: "已发布", sourceIds: ["s"], summary: "CEO A" },
    sources: [{ id: "s", parsedText: "CEO A" }] };
  const job = { id: "j", type: WIKI_LINT_FACT_AUDIT_JOB_TYPE, payload: { entryId: "e", retryDeadline: new Date(Date.now() + 60000).toISOString() } };
  const context = () => ({ executionLease: { jobId: "j", leaseId: "l" }, checkpointData: structuredClone(persistedCheckpoint),
    checkpoint: async patch => { persistedCheckpoint = structuredClone({ ...persistedCheckpoint, ...patch }); return { ok: true }; } });
  const budget = { reserve: async () => ({ ok: true, reservationId: "r" }), settle: async () => ({ ok: true }) };
  const deps = { readResult: async () => null, readSnapshot: async () => structuredClone(snapshot), prepareBudget: async (_job, ctx) => ({ ok: true,
    context: { ...ctx, modelCallBudget: budget, radarBusinessTaskId: "original", modelCallOutputTokenLimit: 128 } }),
    reviewCompanyFactConflicts: async () => [{ entryId: "e", hasConflict: false, conflicts: [] }],
    persistReview: async () => ({ ok: true }) };
  return { snapshot, job, context, deps };
}

test("fact audit resumes the model checkpoint after result persistence conflict and retains the full input fence", async () => {
  const f = fixture();
  let requests = 0;
  const ai = createWikiLintAiReviewService({ getModelConfig: () => ({ model: "test", apiKey: "key" }),
    fetchImpl: async () => { requests++; return { ok: true, json: async () => ({ choices: [{ message: {
      content: JSON.stringify({ reviews: [{ entryId: "e", hasConflict: false, conflicts: [] }] })
    } }] }) }; } });
  let saves = 0;
  const deps = { ...f.deps, reviewCompanyFactConflicts: ai.reviewCompanyFactConflicts,
    persistReview: async payload => {
      assert.deepEqual(payload.expectedSnapshot, f.snapshot);
      assert.deepEqual(payload.executionLease, { jobId: "j", leaseId: "l" });
      return ++saves === 1 ? { ok: false, code: "ENTRY_REVISION_CONFLICT" } : { ok: true };
    } };
  assert.equal((await createWikiLintFactAuditJobService(deps).runJob({ job: f.job, context: f.context() })).code, "ENTRY_REVISION_CONFLICT");
  assert.equal((await createWikiLintFactAuditJobService(deps).runJob({ job: f.job, context: f.context() })).ok, true);
  assert.equal(requests, 1);
  assert.equal(saves, 2);
});

test("fact audit refuses missing ownership, deadlines, sources and unbudgeted contexts before model calls", async () => {
  const f = fixture();
  const model = async () => assert.fail("must not call model");
  for (const alteration of [ { context: {} }, { job: { ...f.job, type: "company-directory-classification" } },
    { job: { ...f.job, payload: { entryId: "e" } } },
    { job: { ...f.job, payload: { ...f.job.payload, retryDeadline: "2000-01-01T00:00:00.000Z" } } },
    { deps: { readSnapshot: async () => ({ ...f.snapshot, sources: [] }) } },
    { deps: { prepareBudget: async () => ({ ok: true, context: {} }) } },
    { deps: { prepareBudget: async () => ({ ok: false, code: "MODEL_BUDGET_EXHAUSTED" }) } } ]) {
    const service = createWikiLintFactAuditJobService({ ...f.deps, reviewCompanyFactConflicts: model, ...alteration.deps });
    assert.equal((await service.runJob({ job: alteration.job || f.job, context: alteration.context || f.context() })).ok, false);
  }
});

test("invalid audit decisions and cancellation cannot save findings; missing save acknowledgement is uncertain", async () => {
  const f = fixture();
  const controller = new AbortController();
  const context = { ...f.context(), signal: controller.signal };
  const save = async () => assert.fail("must not persist");
  await assert.rejects(createWikiLintFactAuditJobService({ ...f.deps, persistReview: save,
    reviewCompanyFactConflicts: async () => [] }).runJob({ job: f.job, context }), /事实审计/);
  await assert.rejects(createWikiLintFactAuditJobService({ ...f.deps, persistReview: save,
    reviewCompanyFactConflicts: async () => { controller.abort(); return f.deps.reviewCompanyFactConflicts(); }
  }).runJob({ job: f.job, context }));
  const uncertain = await createWikiLintFactAuditJobService({ ...f.deps, persistReview: async () => undefined })
    .runJob({ job: f.job, context: f.context() });
  assert.equal(uncertain.code, "FACT_AUDIT_WRITE_UNCERTAIN");
});

test("fixed job deadline is checked after input and budget waits before starting the model", async () => {
  for (const stage of ["input", "budget"]) {
    const f = fixture();
    let at = Date.now();
    const deadline = Date.parse(f.job.payload.retryDeadline);
    const service = createWikiLintFactAuditJobService({ ...f.deps, now: () => at,
      readSnapshot: async () => { if (stage === "input") at = deadline; return structuredClone(f.snapshot); },
      prepareBudget: async (job, context) => { at = deadline; return f.deps.prepareBudget(job, context); },
      reviewCompanyFactConflicts: async () => assert.fail("expired task must not start a model call") });
    assert.equal((await service.runJob({ job: f.job, context: f.context() })).code, "FACT_AUDIT_DEADLINE_EXCEEDED");
  }
});


test("confirmed audit results replay after lost acknowledgement without rereading input or spending budget", async () => {
  const f = fixture();
  const record = { version: 1, jobId: f.job.id, entryId: "e", inputRevision: "saved", sourceIds: ["s"],
    reviewDesignVersion: "wiki-lint-fact-review-v1", reviews: [{ entryId: "e", hasConflict: false, conflicts: [] }] };
  const never = async () => assert.fail("confirmed audit must not rerun");
  const service = createWikiLintFactAuditJobService({ readResult: async () => record, readSnapshot: never,
    prepareBudget: never, reviewCompanyFactConflicts: never, persistReview: never });
  const result = await service.runJob({ job: { ...f.job, payload: { ...f.job.payload, retryDeadline: "2000-01-01T00:00:00.000Z" } }, context: f.context() });
  assert.equal(result.duplicate, true); assert.deepEqual(result.record, record);
  record.entryId = "wrong";
  assert.equal((await service.runJob({ job: f.job, context: f.context() })).code, "FACT_AUDIT_RESULT_CONFLICT");
});
