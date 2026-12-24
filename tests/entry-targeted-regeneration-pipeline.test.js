"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ApprovalFinalizeStep,
  ApprovalMergedCompanyQualityStep
} = require("../entry/entry-approval-pipeline.js");
const {
  createEntryApprovalFinalizeService
} = require("../entry/entry-approval-finalize-service.js");

function buildEntry() {
  return {
    id: "entry_1",
    type: "公司",
    title: "Acme",
    summary: "Acme 是一家企业软件公司。",
    companyIntro: "Acme 是一家企业软件公司。",
    companyIntroData: {},
    sections: {
      公司简介: "Acme 是一家企业软件公司。",
      经营进展: "公司持续推进产品研发并拓展客户合作。"
    },
    formattedSections: {},
    fieldEvidence: [],
    sourceIds: []
  };
}

test("final quality step snapshots canonical target state for publish finalization", async () => {
  const publishedEntry = {
    ...buildEntry(),
    sections: { 观点: "重复内容" }
  };
  const step = new ApprovalMergedCompanyQualityStep({
    finalizeMergedCompanyPublication() {
      return {
        entry: {
          ...publishedEntry,
          sections: { 观点: "", 创始团队: "" },
          companyIntroData: {
            financing: { rounds: [{ date: "", round: "A+轮" }] }
          }
        },
        changes: [],
        audit: { findings: [] }
      };
    },
    async evaluateApprovalQualityGate() {
      return { blocked: null };
    }
  });

  const result = await step.process({
    type: "公司",
    title: "Acme",
    reviewer: "test",
    options: {},
    payload: { targetFields: ["观点", "创始团队", "本轮融资"] },
    state: {},
    draft: { id: "draft_1" },
    repo: { getEntrySources: () => [] },
    publishedEntry,
    targetedRemediationBaseline: buildEntry()
  });

  publishedEntry.sections.观点 = "后续钩子错误回填";
  assert.equal(result.targetedRemediationSource.sections.观点, "");
  assert.equal(result.targetedRemediationSource.sections.创始团队, "");
  assert.equal(
    result.targetedRemediationSource.companyIntroData.financing.rounds[0].date,
    ""
  );
});

test("approval finalize step forwards the canonical target snapshot", async () => {
  const targetedRemediationSource = {
    sections: { 观点: "" },
    companyIntroData: { financing: { rounds: [{ date: "", round: "A+轮" }] } }
  };
  let received = null;
  const step = new ApprovalFinalizeStep({
    async finalizeApprovedDraft(payload) {
      received = payload.targetedRemediationSource;
      return { ok: true };
    },
    companyProfileV2Options: { mode: "write" }
  });

  const result = await step.process({
    state: {},
    repo: {},
    draft: {},
    normalizedDraft: {},
    payload: {},
    options: {},
    reviewer: "test",
    approvalLabel: "自动发布",
    entryId: "entry_1",
    title: "Acme",
    edited: true,
    approvalDecisions: [],
    targetedRemediationBaseline: buildEntry(),
    targetedRemediationSource
  });

  assert.equal(result.result.ok, true);
  assert.equal(received, targetedRemediationSource);
});

test("approval finalizer reapplies the canonical target snapshot after post-publish hooks", async () => {
  const repeated = "公司持续推进产品研发并拓展客户合作。".repeat(20);
  const baseline = {
    ...buildEntry(),
    sections: {
      ...buildEntry().sections,
      经营进展: repeated,
      观点: repeated
    },
    companyIntroData: {
      financing: {
        rounds: [{ date: "2026年7月26日", round: "A+轮", investors: "测试基金" }]
      }
    }
  };
  const approvedEntry = JSON.parse(JSON.stringify(baseline));
  const canonicalTarget = {
    sections: {
      观点: "",
      本轮融资: "| 时间 | 轮次 | 投资方 |\n| --- | --- | --- |\n| - | A+轮 | 测试基金 |"
    },
    formattedSections: {
      本轮融资: {
        kind: "financingData",
        section: "本轮融资",
        rounds: [{ date: "", round: "A+轮", investors: "测试基金" }]
      }
    },
    companyIntroData: {
      financing: {
        rounds: [{ date: "", round: "A+轮", investors: "测试基金" }]
      }
    },
    fieldEvidence: []
  };
  const repo = {
    findEntryById: () => approvedEntry,
    markSourcesUsedBy() {},
    updatePipelineForSourceTitles() {},
    removeDraftById() {}
  };
  const service = createEntryApprovalFinalizeService({
    postPublishHooks: {
      async runEntryPostPublishHooks() {
        approvedEntry.sections.观点 = repeated;
        approvedEntry.companyIntroData.financing.rounds[0].date = "2026年7月26日";
        return { relatedEntries: [], relatedJobs: [] };
      }
    },
    sanitizePublishedCompanyIntroAfterRegeneration() {},
    appendAuditEvent: async () => {}
  });

  const result = await service.finalizeApprovedDraft({
    state: { companyTaxonomy: [] },
    repo,
    draft: { id: "draft_1" },
    normalizedDraft: { sourceIds: [] },
    payload: {
      autoApproved: true,
      targetFields: ["观点", "本轮融资"]
    },
    options: { persist: false, audit: false },
    reviewer: "test",
    approvalLabel: "自动发布",
    entryId: approvedEntry.id,
    title: approvedEntry.title,
    edited: true,
    approvalDecisions: [],
    targetedRemediationBaseline: baseline,
    targetedRemediationSource: canonicalTarget,
    companyProfileV2Options: { mode: "write" }
  });

  assert.equal(result.ok, true);
  assert.equal(approvedEntry.sections.观点, "");
  assert.equal(approvedEntry.sections.经营进展, repeated);
  assert.equal(approvedEntry.companyIntroData.financing.rounds[0].date, "");
});
