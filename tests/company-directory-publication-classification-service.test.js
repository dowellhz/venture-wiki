"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompanyDirectoryPublicationClassificationService } = require("../company/company-directory-publication-classification-service.js");
const { normalizeCompanyDirectoryClassification } = require("../shared/company-directory-classification.js");

function fixture(overrides = {}) {
  const queued = [];
  const audits = [];
  const entry = { id: "merged-company", type: "公司", status: "已发布", title: "合并后的公司", summary: "主营企业软件" };
  const deps = { readEntry: async () => entry, readTaxonomy: async () => [],
    enqueueClassificationRetry: async payload => { queued.push(payload); return { ok: true, jobId: "classification-job" }; },
    appendAuditEvent: async (event, detail) => audits.push({ event, detail }),
    classifyCompanyDirectory: async () => assert.fail("publication must not invoke the model"),
    persistClassification: async () => assert.fail("publication must not persist an unbudgeted result"), ...overrides };
  return { entry, queued, audits, service: createCompanyDirectoryPublicationClassificationService(deps) };
}

test("publication queues the final committed company without running a synchronous model", async () => {
  const f = fixture();
  const before = structuredClone(f.entry);
  const result = await f.service.refreshCommittedEntry({ entryId: f.entry.id, actor: "自动确认", draftId: "draft" });
  assert.equal(result.ok, true);
  assert.equal(result.pending, true);
  assert.equal(result.retryQueued, true);
  assert.equal(result.retryJobId, "classification-job");
  assert.equal(result.error, "");
  assert.equal(f.queued[0].entry, f.entry);
  assert.equal(f.queued[0].actor, "自动确认");
  assert.deepEqual(f.entry, before);
  assert.equal(f.audits[0].detail.draftId, "draft");
});

test("publication preserves company and reports queue rejection, missing acknowledgement and thrown failure", async () => {
  for (const enqueue of [async () => ({ ok: false, error: "queue unavailable" }), async () => undefined,
    async () => { throw new Error("queue failed"); }]) {
    const f = fixture({ enqueueClassificationRetry: enqueue });
    const result = await f.service.refreshCommittedEntry({ entryId: f.entry.id });
    assert.equal(result.ok, true);
    assert.equal(result.pending, true);
    assert.equal(result.retryQueued, false);
    assert.ok(result.error);
    assert.equal(f.entry.status, "已发布");
    assert.equal(f.audits[0].detail.retryQueued, false);
    assert.equal(f.audits[0].detail.reason, result.error);
  }
});

test("publication classification needs only query and queue dependencies", async () => {
  const unavailable = createCompanyDirectoryPublicationClassificationService();
  const available = createCompanyDirectoryPublicationClassificationService({
    readEntry: async () => ({ id: "person", type: "人物" }), readTaxonomy: async () => [],
    enqueueClassificationRetry: async () => assert.fail("unsupported entry") });
  assert.equal(unavailable.isAvailable(), false);
  assert.equal((await unavailable.refreshCommittedEntry()).reason, "service_unavailable");
  assert.equal(available.isAvailable(), true);
  assert.equal((await available.refreshCommittedEntry()).reason, "unsupported_entry");
});

test("publication read failures retain an observable queued retry without pretending classification completed", async () => {
  for (const readEntry of [async () => null, async () => { throw new Error("read failed"); }]) {
    const f = fixture({ readEntry });
    const result = await f.service.refreshCommittedEntry({ entryId: "temporarily-missing" });
    assert.equal(result.pending, true);
    assert.equal(result.retryQueued, true);
    assert.equal(f.queued[0].entry.id, "temporarily-missing");
    assert.ok(result.error);
  }
});

test("publication reuses valid current classification without enqueuing work", async () => {
  const taxonomy = [{ level1: "软件", level2: ["企业软件"] }];
  const f = fixture({ readTaxonomy: async () => taxonomy });
  f.entry.directoryCategoryClassification = normalizeCompanyDirectoryClassification({
    method: "ai", categories: [{ level1: "软件", level2: "企业软件", confidence: 0.9 }]
  }, f.entry, taxonomy, { refreshSignatures: true });
  assert.ok(f.entry.directoryCategoryClassification);
  const result = await f.service.refreshCommittedEntry({ entryId: f.entry.id });
  assert.equal(result.reused, true);
  assert.equal(result.pending, false);
  assert.equal(f.queued.length, 0);
});

test("publication hands first classification to the budgeted persisted worker", async () => {
  const { createCompanyDirectoryClassificationJobService } = require("../company/company-directory-classification-job.js");
  const events = [];
  const entry = { id: "entry", type: "公司", status: "已发布", title: "公司", summary: "软件服务" };
  const budget = {};
  let queued;
  const worker = createCompanyDirectoryClassificationJobService({
    enqueuePersistedJob: async (id, job) => { events.push("queued"); queued = { id, ...job }; return { ok: true }; },
    readEntry: async () => entry, readTaxonomy: async () => [],
    prepareBudget: async (_job, context) => {
      events.push("budget"); return { ok: true, context: { ...context, modelCallBudget: budget } };
    },
    classifyCompanyDirectory: async (_entry, _taxonomy, context) => {
      events.push("model"); assert.equal(context.modelCallBudget, budget); return { categories: ["software"] };
    }, persistClassification: async () => { events.push("persisted"); return { ok: true }; }
  });
  const service = createCompanyDirectoryPublicationClassificationService({
    readEntry: async () => entry, readTaxonomy: async () => [], enqueueClassificationRetry: worker.enqueueForEntry });
  const result = await service.refreshCommittedEntry({ entryId: entry.id });
  assert.equal(result.retryQueued, true);
  assert.deepEqual(events, ["queued"]);
  assert.equal(queued.type, "company-directory-classification");
  assert.equal((await worker.runJob({ job: queued, context: {} })).ok, true);
  assert.deepEqual(events, ["queued", "budget", "model", "persisted"]);
});
