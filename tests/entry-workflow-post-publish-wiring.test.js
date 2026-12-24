const assert = require("node:assert/strict");
const test = require("node:test");

const { createEntryWorkflowPostPublishHooks } = require("../entry/entry-workflow-post-publish-wiring.js");

test("entry workflow post publish wiring extracts CEO names and audits applied names", async () => {
  const audits = [];
  const budget = {};
  const signal = new AbortController().signal;
  const progress = () => {};
  let enrichmentPayload = null;
  const hooks = createEntryWorkflowPostPublishHooks({
    entryPostPublishHooks: (deps) => deps,
    personCeoIngestService: () => ({
      upsertCeoPersonsForCompany: () => ({ ok: true })
    }),
    modelAnalysisService: {
      extractCompanyCeoNames: async (_company, context) => {
        assert.equal(context.modelCallBudget, budget);
        assert.equal(context.signal, signal);
        assert.equal(context.reportProgress, progress);
        assert.equal(context.modelCallOutputTokenLimit, 128);
        return ["张三"];
      }
    },
    appendAuditEvent: async (event, detail) => audits.push({ event, detail }),
    enqueuePersonCeoEnrichmentJobs: (payload) => {
      enrichmentPayload = payload;
      return ["job1"];
    },
    enqueuePersistedJob: async () => {},
    now: () => "2026-07-08T00:00:00.000Z",
    id: () => "id_1"
  });

  const names = await hooks.extractCompanyCeoNames({ id: "entry1", title: "测试公司" }, { draftId: "draft1", actor: "测试",
    modelCallBudget: budget, signal, reportProgress: progress, modelCallOutputTokenLimit: 128 });
  const jobs = hooks.enqueuePersonCeoEnrichmentJobs({ personId: "person1" });

  assert.deepEqual(names, ["张三"]);
  assert.equal(audits[0].event, "person.ceo_name_extraction.applied");
  assert.equal(audits[0].detail.companyName, "测试公司");
  assert.deepEqual(jobs, ["job1"]);
  assert.equal(enrichmentPayload.personId, "person1");
  assert.equal(typeof enrichmentPayload.enqueuePersistedJob, "function");
  assert.equal(typeof enrichmentPayload.appendAuditEvent, "function");
});

test("entry workflow post publish wiring reports unavailable CEO extraction without pretending an empty result", async () => {
  let auditCount = 0;
  const hooks = createEntryWorkflowPostPublishHooks({
    entryPostPublishHooks: (deps) => deps,
    personCeoIngestService: () => ({
      upsertCeoPersonsForCompany: () => ({ ok: true })
    }),
    appendAuditEvent: async () => { auditCount += 1; },
    enqueuePersonCeoEnrichmentJobs: () => [],
    enqueuePersistedJob: async () => {}
  });

  const context = {};
  await assert.rejects(hooks.extractCompanyCeoNames({ id: "entry1" }, context), { code: "CEO_EXTRACTION_UNAVAILABLE" });
  assert.equal(context.modelCallWarnings[0].code, "CEO_EXTRACTION_UNAVAILABLE");
  assert.equal(auditCount, 0);
});

test("entry workflow post publish wiring enqueues remediation only when runtime flag is enabled", async () => {
  const queued = [];
  const hooks = createEntryWorkflowPostPublishHooks({
    entryPostPublishHooks: (deps) => deps,
    personCeoIngestService: () => ({
      upsertCeoPersonsForCompany: () => ({ ok: true })
    }),
    appendAuditEvent: async () => {},
    enqueuePersonCeoEnrichmentJobs: () => [],
    enqueuePersistedJob: async (...args) => {
      queued.push(args);
      return { ok: true, queued: true };
    },
    companyProfileRemediationConfig: {
      enabled: true,
      maxDeferredCycles: 3
    }
  });
  const result = await hooks.enqueueCompanyProfileRemediation({
    entry: {
      id: "entry_profile_1",
      type: "公司",
      title: "待补全公司",
      companyProfileQuality: {
        blocking: false,
        warnings: [{
          code: "weak_ceo_evidence"
        }],
        remediationIntents: [{
          code: "supplement_person_evidence",
          targetFields: ["leadership.ceo"],
          sourceStrategy: "field_targeted_sources"
        }]
      }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(queued.length, 1);
  assert.equal(queued[0][1].type, "company-profile-remediation");
});
