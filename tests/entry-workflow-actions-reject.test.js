const test = require("node:test");
const assert = require("node:assert/strict");
const { createEntryWorkflowService } = require("../entry/entry-workflow-service.js");


test("rejectDraft can update draft sources and pipeline without full state read", async () => {
  const draft = { id: "draft1", title: "测试草稿", sourceIds: ["src1"] };
  const source = { id: "src1", title: "测试资料", verified: "待审核" };
  const pipelineItem = { id: "pipe1", title: "测试资料", status: "处理中", stepsDone: 3 };
  const audits = [];
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    readClientState: async () => ({ entries: [], drafts: [], sources: [source], pipeline: [pipelineItem] }),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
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
      rejectDraftRecord: async ({ draftId, expectedDraftRevision, sourceVerified, pipelinePatch, archivedAt, archiveReason }) => {
        assert.equal(draftId, "draft1");
        assert.equal(expectedDraftRevision, "revision_1");
        assert.equal(archivedAt, "2026-06-14T00:00:00.000Z");
        assert.equal(archiveReason, "manual-review-dismissed");
        source.verified = sourceVerified;
        Object.assign(pipelineItem, pipelinePatch);
        return { ok: true, draft: { ...draft, lifecycleStatus: "已归档", archiveReason }, sources: [source], pipelineItems: [pipelineItem] };
      }
    }
  });

  const result = await service.rejectDraft({ draftId: "draft1", expectedDraftRevision: "revision_1", reviewer: "审核人" });

  assert.equal(result.ok, true);
  assert.equal(source.verified, "草稿已归档");
  assert.equal(pipelineItem.status, "已归档");
  assert.equal(pipelineItem.stepsDone, 5);
  assert.equal(audits[0].type, "draft.archive");
  assert.equal(audits[0].detail.draftId, "draft1");
  assert.deepEqual(result.state.drafts, []);
});

test("rejectDraft can use injected WikiRepositoryV2 boundary", async () => {
  const draft = { id: "draft1", title: "测试草稿", sourceIds: ["src1"] };
  const source = { id: "src1", title: "测试资料", verified: "待审核" };
  const pipelineItem = { id: "pipe1", title: "测试资料", status: "处理中", stepsDone: 3 };
  const calls = [];
  const service = createEntryWorkflowService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    appendAuditEvent: async () => {},
    readClientState: async () => ({ entries: [], drafts: [], sources: [source], pipeline: [pipelineItem] }),
    modelAnalysisService: {},
    minParsedTextLength: 20,
    id: (prefix) => `${prefix}1`,
    now: () => "2026-06-14T00:00:00.000Z",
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
        reject: async ({ draftId, sourceVerified, pipelinePatch }) => {
          calls.push(["reject", draftId]);
          source.verified = sourceVerified;
          Object.assign(pipelineItem, pipelinePatch);
          return { ok: true, draft: { ...draft, lifecycleStatus: "已归档", archiveReason: "manual-review-dismissed" }, sources: [source], pipelineItems: [pipelineItem] };
        }
      }
    }
  });

  const result = await service.rejectDraft({ draftId: "draft1", expectedDraftRevision: "revision_1", reviewer: "审核人" });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["reject", "draft1"]]);
  assert.equal(source.verified, "草稿已归档");
  assert.equal(pipelineItem.status, "已归档");
});
