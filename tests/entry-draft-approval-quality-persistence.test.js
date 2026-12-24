"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createEntryDraftApprovalRepositoryService
} = require("../entry/entry-draft-approval-repository-service.js");

test("repository approval persists a blocked quality decision while retaining the draft", async () => {
  let committed = null;
  const decision = {
    policyVersion: "entry-quality-policy-v1",
    profile: "financing_radar",
    outcome: "blocked",
    gateDecision: "blocked",
    quality: { status: "blocked", score: 35, findings: [] }
  };
  const service = createEntryDraftApprovalRepositoryService({
    workflowRepository: {
      drafts: {
        readApprovalBundle: async () => ({
          drafts: [{ id: "draft_1", title: "示例公司", type: "公司", summary: "已生成正文" }],
          entries: [],
          sources: [],
          pipeline: []
        }),
        commitBlockedQualityDecision: async (payload) => {
          committed = payload;
          return { ok: true, qualityDecisionId: "quality-decision-1" };
        }
      }
    },
    readWorkflowResponseState: async (state) => state,
    appendAuditEvent: async () => {},
    approveDraftInState: async (state) => {
      state.drafts[0].quality = decision.quality;
      return { ok: false, error: "quality blocked", quality: decision.quality, qualityDecision: decision, state };
    },
    now: () => "2026-10-05T00:00:00.000Z"
  });

  const result = await service.approveDraftWithRepository({
    draftId: "draft_1",
    reviewer: "自动质量门禁",
    autoApproved: true
  });

  assert.equal(result.ok, false);
  assert.equal(result.qualityDecisionId, "quality-decision-1");
  assert.equal(result.repositoryBacked, true);
  assert.equal(committed.draft.summary, "已生成正文");
  assert.equal(committed.qualityDecision.decision, decision);
  assert.equal(committed.qualityDecision.actor, "自动质量门禁");
});
