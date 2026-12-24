const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createIngestDraftApprovalService,
  resolveApprovalQualityProfile,
  isUsCompanyRadarOptions
} = require("../ingest/ingest-draft-approval-service.js");

function createState() {
  return {
    entries: [{
      id: "entry_existing",
      title: "测试公司",
      type: "公司",
      status: "已发布"
    }],
    drafts: []
  };
}

test("automatic approval keeps budget context outside the request payload", async () => {
  const context = { modelCallBudget: { reserve: async () => ({ ok: false }) },
    signal: new AbortController().signal, modelCallOutputTokenLimit: 100 };
  const service = createIngestDraftApprovalService({ autoApproveDraft: async (payload, options) => {
    assert.equal(options.executionContext, context);
    assert.equal(payload.executionContext, undefined);
    assert.equal(payload.modelCallBudget, undefined);
    return { ok: false };
  } });
  await service.approveGeneratedDraft(createState(), { id: "d", type: "公司" }, {}, context);
});

test("ingest draft approval skips when auto approval is disabled", async () => {
  let called = false;
  const service = createIngestDraftApprovalService({
    autoApproveDraft: async () => {
      called = true;
      return { ok: true };
    }
  });

  const result = await service.approveGeneratedDraft(createState(), { id: "draft_1", title: "测试公司", type: "公司" }, {
    autoApprove: false
  });

  assert.equal(result, null);
  assert.equal(called, false);
});

test("ingest draft approval marks existing entry updates and prepares async lint", async () => {
  const lintCalls = [];
  const queued = [];
  let approvalOptions = null;
  const service = createIngestDraftApprovalService({
    autoApproveDraft: async ({
      draftId,
      reviewer,
      autoApproved,
      bypassQualityGate,
      qualityProfile
    }, receivedOptions) => {
      approvalOptions = receivedOptions;
      return {
        ok: true,
        draftId,
        reviewer,
        autoApproved,
        bypassQualityGate,
        qualityProfile
      };
    },
    autoLintState: async ({ actor, autoApply }) => {
      const pass = { ok: true, actor, autoApply, index: lintCalls.length };
      lintCalls.push(pass);
      return pass;
    },
    enqueueAutoLintJob: async (payload) => {
      queued.push(payload);
      return { ok: true, async: true, pending: true, jobId: "job_wiki_lint_entry" };
    },
    deferCompanyDirectoryClassificationUntilCommitted: true
  });

  const result = await service.approveGeneratedDraft(createState(), { id: "draft_2", title: "测试公司", type: "公司" }, {
    uploader: "测试用户",
    bypassQualityGate: true,
    qualityProfile: "custom_profile"
  });

  assert.equal(result.ok, true);
  assert.equal(result.reviewer, "测试用户");
  assert.equal(result.bypassQualityGate, true);
  assert.equal(result.qualityProfile, "custom_profile");
  assert.equal(approvalOptions.deferCompanyDirectoryClassificationUntilCommitted, true);
  assert.equal(result.updatedExisting, true);
  assert.equal(lintCalls.length, 0);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].options.uploader, "测试用户");
  assert.equal(result.lint.async, true);
  assert.equal(result.lint.pending, true);
  assert.equal(result.lint.jobId, "job_wiki_lint_entry");
});

test("ingest draft approval falls back to sync lint when queue is unavailable", async () => {
  const lintCalls = [];
  const service = createIngestDraftApprovalService({
    autoApproveDraft: async () => ({ ok: true }),
    autoLintState: async ({ actor, autoApply }) => {
      const pass = { ok: true, actor, autoApply, index: lintCalls.length };
      lintCalls.push(pass);
      return pass;
    }
  });

  const result = await service.approveGeneratedDraft(createState(), { id: "draft_3", title: "测试公司", type: "公司" }, {
    uploader: "测试用户"
  });

  assert.equal(result.ok, true);
  assert.equal(lintCalls.length, 2);
  assert.equal(lintCalls[0].actor, "测试用户");
  assert.equal(lintCalls[1].actor, "测试用户复检");
  assert.deepEqual(result.lint.passes, lintCalls);
});

test("ingest draft approval resolves radar quality profiles", () => {
  assert.equal(resolveApprovalQualityProfile({ channel: "融资雷达" }), "financing_radar");
  assert.equal(resolveApprovalQualityProfile({ uploader: "融资雷达后台" }), "financing_radar");
  assert.equal(resolveApprovalQualityProfile({ jobOrigin: "financing_radar" }), "financing_radar");
  assert.equal(resolveApprovalQualityProfile({ channel: "US公司雷达" }), "us_company_radar");
  assert.equal(resolveApprovalQualityProfile({ uploader: "US radar" }), "us_company_radar");
  assert.equal(resolveApprovalQualityProfile({ origin: "us_company_radar" }), "us_company_radar");
  assert.equal(resolveApprovalQualityProfile({ qualityProfile: "manual" }), "manual");
  assert.equal(resolveApprovalQualityProfile({ channel: "网页上传" }), "");
});

test("ingest draft approval detects US radar options", () => {
  assert.equal(isUsCompanyRadarOptions({ sourceType: "US公司雷达" }), true);
  assert.equal(isUsCompanyRadarOptions({ sourceType: "US雷达" }), true);
  assert.equal(isUsCompanyRadarOptions({ channel: "US雷达" }), true);
  assert.equal(isUsCompanyRadarOptions({ uploader: "US雷达后台" }), true);
  assert.equal(isUsCompanyRadarOptions({ jobOrigin: "us_company_radar" }), true);
  assert.equal(isUsCompanyRadarOptions({ origin: "us_company_radar" }), true);
  assert.equal(isUsCompanyRadarOptions({ channel: "融资雷达" }), false);
});
