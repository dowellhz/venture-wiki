/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const {
  FINANCING_REVIEW_RECOVERY_POLICY_VERSION,
  createFinancingRetainedDraftRecoveryService,
  isAutomaticallyRecoverableGate,
  recoveryFingerprint
} = require("../../radar-company/financing-retained-draft-recovery-service.js");

function createFixture({
  candidate,
  draft,
  latestDraft = null,
  entries = [],
  approval,
  approvalError,
  autoFix = null,
  scheduleRetry = null,
  completeRecoveredCandidate = async () => {},
  jobSummaries = [],
  missingJobIds = [],
  readDraftById = async () => draft,
  writeDraftRecord = async () => ({ ok: true })
}) {
  const marks = [];
  const audits = [];
  const approvalCalls = [];
  const summaryReads = [];
  const latestDraftReads = [];
  const state = { entries, financingRadar: { candidates: [candidate] } };
  const service = createFinancingRetainedDraftRecoveryService({
    jobStore: {
      readIngestJob: async (jobId) => {
        if (missingJobIds.includes(jobId)) return null;
        return jobSummaries.find((job) => job.id === jobId) || completedJob({ id: jobId || "job_1", draftId: draft.id });
      },
      readIngestJobSummaries: async (options) => {
        summaryReads.push(options);
        return jobSummaries;
      }
    },
    readDraftById,
    readLatestCompanyDraftByTitle: async (...args) => {
      latestDraftReads.push(args);
      return latestDraft;
    },
    writeDraftRecord,
    autoFixRetainedDraft: autoFix,
    findExistingEntry: (companyName, availableEntries) => availableEntries.find((entry) => entry.title === companyName),
    approveRetainedDraft: async (draftId) => {
      approvalCalls.push(draftId);
      if (approvalError) throw approvalError;
      return approval;
    },
    markCandidateAutoIngest: async (target, patch) => marks.push({ target, patch }),
    scheduleCandidateAutoIngestRetry: scheduleRetry,
    completeRecoveredCandidate,
    audit: { record: async (type, detail) => audits.push({ type, detail }) },
    now: () => "2026-07-22T09:00:00.000Z"
  });
  return { service, state, marks, audits, approvalCalls, summaryReads, latestDraftReads };
}

function completedJob({ id = "job_1", draftId = "draft_1", completedAt = "2026-07-22T08:00:00.000Z" } = {}) {
  return {
    id,
    type: "ingest-materials",
    status: "completed",
    payload: { companyName: "测试公司", channel: "融资雷达" },
    result: { ok: true, autoApproved: false, draftId, companyName: "测试公司" },
    completedAt
  };
}

function failedCandidate() {
  return {
    id: "candidate_1",
    companyName: "测试公司",
    autoIngestStatus: "failed",
    autoIngestJobId: "job_1",
    autoIngestEntryId: "",
    entryId: ""
  };
}

function financingDraft() {
  return {
    id: "draft_1",
    title: "测试公司",
    type: "公司",
    status: "review",
    qualityProfile: "financing_radar",
    updatedAt: "2026-07-22T08:00:00.000Z",
    summary: "测试公司是一家企业软件服务商。",
    companyIntro: "测试公司面向企业客户提供知识管理软件和相关服务。",
    sections: { 核心业务: "企业知识管理软件" },
    fieldEvidence: []
  };
}

module.exports = { test, assert, FINANCING_REVIEW_RECOVERY_POLICY_VERSION, createFinancingRetainedDraftRecoveryService, isAutomaticallyRecoverableGate, recoveryFingerprint, createFixture, completedJob, failedCandidate, financingDraft };
