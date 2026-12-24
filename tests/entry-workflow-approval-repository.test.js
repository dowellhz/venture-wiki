const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryWorkflowService } = require("../entry/entry-workflow-service.js");


test("approveDraft can commit approval through repository without full state read", async () => {
  const draft = {
    id: "draft1",
    title: "测试行业",
    type: "行业",
    summary: "测试行业摘要",
    companyIntro: "测试行业介绍",
    sections: { 行业定义: "行业定义正文" },
    sourceIds: ["src1"],
    tags: ["行业"],
    createdAt: "2026-06-14T00:00:00.000Z"
  };
  const source = {
    id: "src1",
    title: "测试行业资料",
    parsedText: "测试行业资料正文".repeat(20),
    publicPages: [],
    usedBy: []
  };
  const pipelineItem = { id: "pipe1", title: "测试行业资料", status: "待审核", stepsDone: 5 };
  let committed = null;
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async () => {},
    readClientState: async () => ({ entries: committed?.entry ? [committed.entry] : [], drafts: [], sources: committed?.sources || [], pipeline: committed?.pipeline || [] }),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_new`,
    now: () => "2026-06-14T01:00:00.000Z",
    cleanText: (text) => text,
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    postgresWikiStore: {
      readDraftApprovalState: async (draftId) => {
        assert.equal(draftId, "draft1");
        return {
          entries: [],
          drafts: [JSON.parse(JSON.stringify(draft))],
          sources: [JSON.parse(JSON.stringify(source))],
          pipeline: [JSON.parse(JSON.stringify(pipelineItem))]
        };
      },
      commitApprovedDraftState: async (payload) => {
        committed = JSON.parse(JSON.stringify(payload));
        return { ok: true, entryId: payload.entry.id, qualityDecisionId: "qd-1" };
      }
    }
  });

  const result = await service.approveDraft({ draftId: "draft1", reviewer: "审核人", bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.equal(result.repositoryBacked, true);
  assert.equal(result.qualityDecisionId, "qd-1");
  assert.equal(committed.draftId, "draft1");
  assert.equal(committed.entry.title, "测试行业");
  assert.equal(committed.entry.status, "已发布");
  assert.deepEqual(committed.entry.sourceIds, ["src1"]);
  assert.equal(committed.sources[0].verified, "人工确认通过");
  assert.equal(committed.sources[0].usedBy[0], committed.entry.id);
  assert.equal(committed.pipeline[0].status, "已发布");
  assert.equal(committed.pipeline[0].stepsDone, 6);
  assert.deepEqual(committed.publicationEvent, {
    actor: "审核人",
    edited: false,
    sourceIds: ["src1"],
    autoApproved: false,
    bypassQualityGate: true,
    versionReason: "草稿批准并发布",
    versionSource: "draft_approval",
    occurredAt: "2026-06-14T01:00:00.000Z"
  });
  assert.equal(committed.qualityDecision.decision.outcome, "allowed");
  assert.equal(committed.qualityDecision.decision.policyVersion, "entry-quality-policy-v1");
});

test("approveDraft can use injected WikiRepositoryV2 boundary", async () => {
  const draft = {
    id: "draft1",
    title: "测试行业",
    type: "行业",
    summary: "测试行业摘要",
    companyIntro: "测试行业介绍",
    sections: { 行业定义: "行业定义正文" },
    sourceIds: ["src1"],
    createdAt: "2026-06-14T00:00:00.000Z"
  };
  const source = {
    id: "src1",
    title: "测试行业资料",
    parsedText: "测试行业资料正文".repeat(20),
    publicPages: [],
    usedBy: []
  };
  const pipelineItem = { id: "pipe1", title: "测试行业资料", status: "待审核", stepsDone: 5 };
  const calls = [];
  let committed = null;
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async () => {},
    readClientState: async () => ({ entries: committed?.entry ? [committed.entry] : [], drafts: [], sources: committed?.sources || [], pipeline: committed?.pipeline || [] }),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}_new`,
    now: () => "2026-06-14T01:00:00.000Z",
    cleanText: (text) => text,
    isUsableSourcePage: () => true,
    normalizeWikiText: (text) => String(text || ""),
    normalizeCompanyIntroText: (text) => text,
    normalizeType: (type) => type,
    ensureDetailedCompanyIntro: (text) => text,
    selectSectionsForAnalysis: () => ({}),
    syncCompanyIntroSection: (_type, sections) => sections,
    normalizeSections: (_type, sections) => sections,
    wikiRepositoryV2: {
      drafts: {
        readApprovalBundle: async (draftId) => {
          calls.push(["readApprovalBundle", draftId]);
          return {
            entries: [],
            drafts: [JSON.parse(JSON.stringify(draft))],
            sources: [JSON.parse(JSON.stringify(source))],
            pipeline: [JSON.parse(JSON.stringify(pipelineItem))]
          };
        },
        commitApproval: async (payload) => {
          calls.push(["commitApproval", payload.draftId]);
          committed = JSON.parse(JSON.stringify(payload));
          return { ok: true, entryId: payload.entry.id, qualityDecisionId: "qd-2" };
        }
      }
    }
  });

  const result = await service.approveDraft({ draftId: "draft1", reviewer: "审核人", bypassQualityGate: true });

  assert.equal(result.ok, true);
  assert.equal(result.repositoryBacked, true);
  assert.equal(result.qualityDecisionId, "qd-2");
  assert.deepEqual(calls, [["readApprovalBundle", "draft1"], ["commitApproval", "draft1"]]);
  assert.equal(committed.entry.title, "测试行业");
  assert.equal(committed.sources[0].verified, "人工确认通过");
});
