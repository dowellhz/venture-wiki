"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createFinancingRetainedDraftRecoveryService
} = require("../radar-company/financing-retained-draft-recovery-service.js");

test("one retained-draft recovery failure does not abort later candidates", async () => {
  const firstCandidate = failedCandidate("candidate_1", "第一家公司", "job_1");
  const secondCandidate = failedCandidate("candidate_2", "第二家公司", "job_2");
  const completed = [];
  const audits = [];
  const service = createFinancingRetainedDraftRecoveryService({
    jobStore: {
      readIngestJob: async (jobId) => completedJob(jobId, `${jobId}_draft`),
      readIngestJobSummaries: async () => []
    },
    readDraftById: async (draftId) => financingDraft(draftId),
    autoFixRetainedDraft: async () => ({ ok: true }),
    approveRetainedDraft: async (draftId) => {
      if (draftId === "job_1_draft") throw new Error("temporary approval failure");
      return { ok: true, entryId: "entry_2" };
    },
    findExistingEntry: () => null,
    markCandidateAutoIngest: async () => {},
    completeRecoveredCandidate: async (candidate) => completed.push(candidate.id),
    audit: { record: async (type, detail) => audits.push({ type, detail }) }
  });

  const result = await service.recoverRetainedDrafts({
    financingRadar: { candidates: [firstCandidate, secondCandidate] }
  }, { autoIngestReviewRecoveryMaxPerRun: 2 });

  assert.deepEqual(result, { attempted: 2, published: 1, blocked: 0 });
  assert.deepEqual(completed, ["candidate_2"]);
  assert.equal(audits.some((event) => event.type.endsWith(".failure")), true);
});

function failedCandidate(id, companyName, autoIngestJobId) {
  return {
    id,
    companyName,
    autoIngestStatus: "failed",
    autoIngestJobId,
    autoIngestEntryId: "",
    entryId: ""
  };
}

function completedJob(id, draftId) {
  return {
    id,
    status: "completed",
    payload: { companyName: "测试公司", channel: "融资雷达" },
    result: { ok: true, autoApproved: false, draftId }
  };
}

function financingDraft(id) {
  return {
    id,
    title: "测试公司",
    type: "公司",
    status: "review",
    qualityProfile: "financing_radar",
    summary: "测试公司是一家企业软件服务商。",
    companyIntro: "测试公司面向企业客户提供知识管理软件和相关服务。",
    sections: { 核心业务: "企业知识管理软件" },
    fieldEvidence: []
  };
}
