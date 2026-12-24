"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
  createCompanyProfileRemediationJobService,
  isRemediationJobDeferred,
  prepareRemediationJob
} = require("../company/company-profile-remediation-job.js");

function actionableCompany() {
  return {
    id: "entry_company_1",
    type: "公司",
    title: "结构化测试公司",
    updatedAt: "2026-07-26T00:00:00.000Z",
    companyProfileQuality: {
      profile: "company_profile_v2",
      blocking: false,
      warnings: [{ code: "leadership_evidence_weak", message: "CEO 证据不足" }],
      remediationIntents: [{
        code: "supplement_leadership",
        targetFields: ["leadership.ceo"],
        sourceStrategy: "official_leadership_sources"
      }]
    }
  };
}

test("company profile remediation job preparation is deterministic and nonblocking", () => {
  const first = prepareRemediationJob({ entry: actionableCompany(), enabled: true });
  const second = prepareRemediationJob({ entry: actionableCompany(), enabled: true });
  assert.equal(first.ok, true);
  assert.equal(first.jobId, second.jobId);
  assert.equal(first.payload.remediationPlan.preservationPolicy.archiveEntry, false);
  assert.equal(first.payload.remediationPlan.preservationPolicy.bypassQualityGate, false);

  const blocked = actionableCompany();
  blocked.companyProfileQuality.blocking = true;
  assert.equal(prepareRemediationJob({ entry: blocked, enabled: true }).reason, "blocking_quality_issue");
  assert.equal(prepareRemediationJob({ entry: actionableCompany(), enabled: false }).reason, "disabled");
  assert.equal(prepareRemediationJob({
    entry: actionableCompany(),
    enabled: true,
    context: { remediationPlan: first.payload.remediationPlan }
  }).reason, "remediation_publish");
  assert.equal(prepareRemediationJob({
    entry: actionableCompany(),
    enabled: true,
    context: { targetFields: ["技术与产品壁垒", "竞争格局与差异化"] }
  }).reason, "targeted_publish");
});

test("optional identity domain warnings do not enqueue body regeneration", () => {
  const entry = actionableCompany();
  entry.companyProfileQuality = {
    blocking: false,
    warnings: [{ code: "missing_identity_domain", message: "官网待补" }],
    remediationIntents: [{
      code: "supplement_identity_domain",
      targetFields: ["identity.domain"],
      sourceStrategy: "official_domain"
    }]
  };

  const result = prepareRemediationJob({ entry, enabled: true });

  assert.equal(result.ok, true);
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "no_actionable_quality_issue");
});

test("company profile remediation enqueue persists only the plan and identifiers", async () => {
  const calls = [];
  const service = createCompanyProfileRemediationJobService({
    enabled: true,
    now: () => "2026-07-26T00:00:00.000Z",
    enqueuePersistedJob: async (...args) => {
      calls.push(args);
      return { ok: true, queued: true, status: "queued" };
    }
  });
  const result = await service.enqueueForPublishedEntry({
    entry: actionableCompany(),
    actor: "测试发布"
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], result.jobId);
  assert.equal(calls[0][1].type, COMPANY_PROFILE_REMEDIATION_JOB_TYPE);
  assert.equal(calls[0][1].payload.entryId, "entry_company_1");
  assert.equal(calls[0][1].payload.remediationPlan.targetSections[0], "CEO");
  assert.equal(calls[0][1].payload.notBefore, "2026-07-26T00:00:10.000Z");
  assert.equal(isRemediationJobDeferred({
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    payload: calls[0][1].payload
  }, Date.parse("2026-07-26T00:00:05.000Z")), true);
});

test("company profile remediation job schedules bounded delayed retries", async () => {
  const queued = [];
  const service = createCompanyProfileRemediationJobService({
    enabled: true,
    maxDeferredCycles: 2,
    enqueuePersistedJob: async (...args) => {
      queued.push(args);
      return { ok: true, queued: true };
    }
  });
  const prepared = prepareRemediationJob({ entry: actionableCompany(), enabled: true });
  const job = {
    id: prepared.jobId,
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    payload: prepared.payload
  };
  const result = await service.runJob({
    job,
    remediationService: {
      remediateEntry: async (payload) => {
        assert.equal(payload.remediationPlan.planId, prepared.payload.remediationPlan.planId);
        return {
          ok: true,
          entryId: payload.entryId,
          status: "deferred",
          nextRetryAt: "2026-07-27T00:00:00.000Z"
        };
      }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.deferredCycle, 1);
  assert.equal(queued[0][1].payload.notBefore, "2026-07-27T00:00:00.000Z");
  assert.equal(queued[0][1].payload.deferredCycle, 1);
  assert.equal(isRemediationJobDeferred({
    type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
    payload: queued[0][1].payload
  }, Date.parse("2026-07-26T00:00:00.000Z")), true);
});

test("company profile remediation waits until the enqueued source revision is visible", async () => {
  const queued = [];
  const service = createCompanyProfileRemediationJobService({
    enabled: true,
    initialDelayMs: 10_000,
    now: () => "2026-07-26T00:00:00.000Z",
    readEntry: async () => ({
      id: "entry_company_1",
      companyProfileQuality: { sourceRevision: "company-profile:2:old" }
    }),
    enqueuePersistedJob: async (...args) => {
      queued.push(args);
      return { ok: true, queued: true };
    }
  });
  const result = await service.runJob({
    job: {
      id: "job_commit_barrier",
      type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
      payload: {
        entryId: "entry_company_1",
        sourceRevision: "company-profile:2:new",
        remediationPlan: { planId: "plan_new" }
      }
    },
    remediationService: {
      remediateEntry: async () => assert.fail("stale entry must not be remediated")
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.reason, "source_revision_not_visible");
  assert.equal(result.deferredCycle, 1);
  assert.equal(queued[0][1].payload.notBefore, "2026-07-26T00:00:10.000Z");
});

test("company profile remediation job stops enqueueing after deferred cycle limit", async () => {
  const service = createCompanyProfileRemediationJobService({
    enabled: true,
    maxDeferredCycles: 1,
    enqueuePersistedJob: async () => assert.fail("retry must be exhausted")
  });
  const result = await service.runJob({
    job: {
      id: "job_retry_limit",
      type: COMPANY_PROFILE_REMEDIATION_JOB_TYPE,
      payload: {
        entryId: "entry_company_1",
        deferredCycle: 1,
        remediationPlan: { planId: "plan_1" }
      }
    },
    remediationService: {
      remediateEntry: async () => ({
        ok: true,
        status: "deferred",
        nextRetryAt: "2026-07-27T00:00:00.000Z"
      })
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.retryExhausted, true);
});

test("disabled company profile remediation worker does not execute queued work", async () => {
  const service = createCompanyProfileRemediationJobService({
    enabled: false
  });
  const result = await service.runJob({
    job: {
      id: "job_disabled",
      payload: { entryId: "entry_disabled" }
    },
    remediationService: {
      remediateEntry: async () => assert.fail("disabled remediation must not execute")
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "skipped");
  assert.equal(result.reason, "disabled");
});
