"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const { createCompanyDirectoryClassificationJobService } = require("../company/company-directory-classification-job.js");

test("leased classification save conflicts hand off persisted results without resetting attempts", async () => {
  for (const code of ["ENTRY_REVISION_CONFLICT", "CLASSIFICATION_TAXONOMY_CONFLICT", "CLASSIFICATION_VERSION_SAVE_FAILED", "CLASSIFICATION_WRITE_FAILED"]) {
    const entry = { id: "e", type: "公司", title: "测试", summary: "服务" };
    const parent = { id: "p", payload: { entryId: "e", attempt: 1, retryLimit: 2 },
      checkpoint: { companyDirectoryClassification: { result: "durable" } } };
    let child;
    const lease = { jobId: "p", leaseId: "owner" };
    const service = createCompanyDirectoryClassificationJobService({
      readEntry: async () => entry, readTaxonomy: async () => [],
      classifyCompanyDirectory: async () => ({ categories: ["software"] }),
      persistClassification: async () => Result.fail("save failed", { code }),
      enqueuePersistedJob: async () => assert.fail("must not use unguarded queue"),
      enqueueOwnedRetry: async (execution, { decideRetry }) => {
        assert.deepEqual(execution, lease);
        const decision = decideRetry(parent, "2026-09-29T00:00:00Z");
        child = decision.job;
        return decision;
      }
    });
    const result = await service.runJob({ job: { ...parent, checkpoint: { unconfirmed: true } }, context: { executionLease: lease } });
    assert.equal(result.status, "retry_enqueued");
    assert.equal(result.classificationApplied, false);
    assert.equal(result.failure, code);
    assert.equal(child.payload.attempt, 2);
    assert.deepEqual(child.checkpoint, parent.checkpoint);
  }
});

test("leased retries fail closed on missing owner queue, ownership loss, or aborted execution", async () => {
  const entry = { id: "e", type: "公司", title: "测试" };
  let enqueued = 0;
  const deps = { readEntry: async () => entry, classifyCompanyDirectory: async () => null,
    enqueuePersistedJob: async () => assert.fail("must not fall back") };
  const input = { job: { id: "p", payload: { entryId: "e" } }, context: { executionLease: { jobId: "p", leaseId: "old" } } };
  assert.equal((await createCompanyDirectoryClassificationJobService(deps).runJob(input)).code, "CLASSIFICATION_RETRY_UNAVAILABLE");
  const service = createCompanyDirectoryClassificationJobService({ ...deps,
    classifyCompanyDirectory: async () => ({ categories: ["software"] }),
    persistClassification: async () => Result.fail("lost", { code: "JOB_EXECUTION_LEASE_LOST" }),
    enqueueOwnedRetry: async () => { enqueued++; } });
  assert.equal((await service.runJob(input)).code, "JOB_EXECUTION_LEASE_LOST");
  const controller = new AbortController(); controller.abort();
  await assert.rejects(createCompanyDirectoryClassificationJobService(deps).runJob({ ...input,
    context: { ...input.context, signal: controller.signal } }), { name: "AbortError" });
  assert.equal(enqueued, 0);
});

test("uncertain classification commit is re-read before any retry model call", async () => {
  const { getCompanyDirectoryClassificationSignature, getCompanyDirectoryTaxonomySignature } = require("../shared/company-investment-category-matcher.js");
  let entry = { id: "e", type: "公司", title: "测试", summary: "企业软件" };
  const taxonomy = [{ level1: "企业服务", level2: ["SaaS"] }];
  let modelCalls = 0;
  let retry;
  const service = createCompanyDirectoryClassificationJobService({
    readEntry: async () => entry, readTaxonomy: async () => taxonomy,
    classifyCompanyDirectory: async () => {
      modelCalls++;
      return { method: "ai", categories: [{ level1: "企业服务", level2: "SaaS", confidence: 0.9 }],
        sourceSignature: getCompanyDirectoryClassificationSignature(entry),
        taxonomySignature: getCompanyDirectoryTaxonomySignature(taxonomy) };
    },
    persistClassification: async ({ classification }) => {
      entry = { ...entry, directoryCategoryClassification: classification };
      throw Object.assign(new Error("response lost after commit"), { code: "ECONNRESET" });
    },
    enqueueOwnedRetry: async (execution, { decideRetry }) => {
      const decision = decideRetry({ id: execution.jobId, payload: { entryId: "e", attempt: 1 } }, "2026-09-29T00:00:00Z");
      retry = decision.job;
      return decision;
    }, now: () => "2026-09-29T00:06:00Z"
  });
  const first = await service.runJob({ job: { id: "p", payload: { entryId: "e" } }, context: { executionLease: { jobId: "p", leaseId: "owner" } } });
  assert.equal(first.failure, "CLASSIFICATION_WRITE_UNCERTAIN");
  const next = await service.runJob({ job: retry, context: { executionLease: { jobId: retry.id, leaseId: "next-owner" } } });
  assert.equal(next.reason, "classification_current");
  assert.equal(modelCalls, 1);
});

test("expired classification jobs stop before budget/model and deadline crossing preserves saved artifacts", async () => {
  const job = { id: "p", payload: { entryId: "e", retryDeadline: "2026-09-29T01:00:00Z" } };
  let at = "2026-09-29T00:00:00Z";
  let models = 0;
  let savedArtifact = null;
  let writes = 0;
  const deps = { now: () => at, readEntry: async () => ({ id: "e", type: "公司", title: "测试" }),
    prepareBudget: async (_job, context) => ({ ok: true, context }),
    classifyCompanyDirectory: async (_entry, _taxonomy, context) => {
      models++;
      assert.ok(context.signal);
      savedArtifact = { categories: ["software"] };
      at = "2026-09-29T01:00:00Z";
      return savedArtifact;
    }, persistClassification: async () => { writes++; return Result.ok(); } };
  const service = createCompanyDirectoryClassificationJobService(deps);
  const result = await service.runJob({ job });
  assert.equal(result.reason, "retry_deadline_exhausted");
  assert.ok(savedArtifact);
  assert.equal(writes, 0);
  assert.equal(models, 1);
  assert.equal((await service.runJob({ job })).reason, "retry_deadline_exhausted");
  assert.equal(models, 1);
  const invalid = await service.runJob({ job: { ...job, payload: { ...job.payload, retryDeadline: "bad" } } });
  assert.equal(invalid.code, "CLASSIFICATION_RETRY_HISTORY_INVALID");
  assert.equal(models, 1);
});

test("deadline and caller cancellation reach classification transport without scheduling retry", async () => {
  const { setTimeout: delay } = require("node:timers/promises");
  for (const callerAbort of [false, true]) {
    const controller = new AbortController();
    const deadline = new Date(Date.now() + (callerAbort ? 60000 : 80)).toISOString();
    let writes = 0;
    const service = createCompanyDirectoryClassificationJobService({
      readEntry: async () => ({ id: "e", type: "公司", title: "测试" }),
      classifyCompanyDirectory: async (_entry, _taxonomy, { signal }) => {
        if (callerAbort) controller.abort();
        await delay(1000, null, { signal });
      },
      persistClassification: async () => { writes++; },
      enqueueOwnedRetry: async () => assert.fail("cancelled attempt cannot enqueue")
    });
    await assert.rejects(service.runJob({ job: { id: "p", payload: { entryId: "e", retryDeadline: deadline } },
      context: { signal: controller.signal, executionLease: { jobId: "p", leaseId: "l" } } }), { name: "AbortError" });
    assert.equal(writes, 0);
  }
});
