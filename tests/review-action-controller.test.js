const assert = require("node:assert/strict");
const test = require("node:test");
const { create: createReviewVm } = require("../frontend/review-view-model.js");
const { create: createReviewActions } = require("../frontend/review-action-controller.js");

function createAppVm() {
  let backendAvailable = false;
  return {
    getBackendAvailable: () => backendAvailable,
    setBackendAvailable: (value) => {
      backendAvailable = Boolean(value);
      return backendAvailable;
    }
  };
}

test("review action controller approves draft locally through view model plan", async () => {
  let state = {
    entries: [],
    drafts: [{
      id: "draft_1",
      title: "具身智能",
      type: "行业",
      summary: "摘要",
      companyIntro: "正文",
      sections: { 摘要: "摘要" },
      sourceIds: ["source_1"],
      tags: ["行业", "AI 草稿"],
      createdAt: "2026-06-20T00:00:00.000Z"
    }],
    sources: [{ id: "source_1", title: "材料 A", publicPages: [{ rawText: "这是一段足够长的网页正文，可以作为发布证据。" }] }],
    pipeline: [{ id: "pipe_1", title: "材料 A", status: "待更新", stepsDone: 5 }]
  };
  let selectedDraftId = "draft_1";
  const routeCalls = [];
  let switchedView = "";
  let rendered = false;
  const reviewVm = createReviewVm({
    getDrafts: () => state.drafts,
    getEntries: () => state.entries,
    getSources: () => state.sources,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });
  const controller = createReviewActions({
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: reviewVm,
    appViewModel: createAppVm(),
    readDraftForm: (draft) => ({
      title: draft.title,
      type: draft.type,
      summary: draft.summary,
      companyIntro: draft.companyIntro,
      sections: draft.sections
    }),
    syncCompanyIntroSection: (_type, sections) => sections,
    id: () => "entry_1",
    now: () => "2026-06-24T00:00:00.000Z",
    normalizeTimestamp: (value) => value,
    switchView: (view) => { switchedView = view; },
    render: () => { rendered = true; },
    selectPublishedEntryRoute: (entryId, fallbackType) => routeCalls.push([entryId, fallbackType]),
    alertUser: (message) => assert.fail(message)
  });

  await controller.approveDraft("draft_1");

  assert.equal(state.entries[0].id, "entry_1");
  assert.equal(state.drafts.length, 0);
  assert.equal(state.sources[0].verified, "人工确认通过");
  assert.equal(state.pipeline[0].status, "已发布");
  assert.deepEqual(routeCalls, [["entry_1", "行业"]]);
  assert.equal(switchedView, "wiki");
  assert.equal(rendered, true);
});

test("review action controller rejects draft locally when backend is unavailable", async () => {
  let state = {
    entries: [],
    drafts: [{ id: "draft_1", sourceIds: ["source_1"] }],
    sources: [{ id: "source_1", verified: "待确认" }],
    pipeline: []
  };
  let selectedDraftId = "draft_1";
  let rendered = false;
  const reviewVm = createReviewVm({
    getDrafts: () => state.drafts,
    getSources: () => state.sources,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });
  const controller = createReviewActions({
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: reviewVm,
    appViewModel: createAppVm(),
    render: () => { rendered = true; }
  });

  await controller.rejectDraft("draft_1");

  assert.deepEqual(state.drafts, []);
  assert.equal(state.sources[0].verified, "草稿已归档");
  assert.equal(selectedDraftId, "");
  assert.equal(rendered, true);
});

test("review action controller silently removes a draft that expired before approval", async () => {
  let state = {
    entries: [],
    drafts: [{ id: "draft_expired", title: "过期融资稿", type: "公司", sections: {} }],
    sources: [],
    pipeline: []
  };
  let selectedDraftId = "draft_expired";
  let rendered = false;
  const reviewVm = createReviewVm({
    getDrafts: () => state.drafts,
    getEntries: () => state.entries,
    getSources: () => state.sources,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });
  const controller = createReviewActions({
    apiBase: "/",
    apiClient: {
      postJson: async () => ({
        ok: false,
        error: "融资雷达草稿已超过 7 天发布窗口",
        publicationFreshness: { expired: true }
      })
    },
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: reviewVm,
    appViewModel: createAppVm(),
    readDraftForm: (draft) => ({ ...draft }),
    render: () => { rendered = true; },
    alertUser: (message) => assert.fail(`不应弹出过期提示：${message}`)
  });

  await controller.approveDraft("draft_expired");

  assert.deepEqual(state.drafts, []);
  assert.equal(selectedDraftId, "");
  assert.equal(rendered, true);
});

test("review action controller merges compact approval patches without replacing unrelated state", async () => {
  let state = {
    entries: [{ id: "entry_existing", title: "Existing" }],
    drafts: [{ id: "draft_compact", title: "Compact", type: "公司", summary: "draft", sections: {} }],
    sources: [{ id: "source_existing" }],
    pipeline: [{ id: "pipeline_existing", status: "待处理" }],
    serverInfo: { version: "keep" }
  };
  let selectedDraftId = "draft_compact";
  const reviewVm = createReviewVm({
    getDrafts: () => state.drafts,
    getEntries: () => state.entries,
    getSources: () => state.sources,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });
  const controller = createReviewActions({
    apiBase: "/",
    apiClient: {
      postJson: async () => ({
        ok: true,
        entryId: "entry_compact",
        statePatch: {
          version: 1,
          upsert: {
            entries: [{ id: "entry_compact", title: "Compact" }],
            sources: [{ id: "source_new", verified: "人工确认通过" }],
            pipeline: [{ id: "pipeline_existing", status: "已发布" }]
          },
          remove: { drafts: ["draft_compact"] }
        }
      })
    },
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: reviewVm,
    appViewModel: createAppVm(),
    readDraftForm: (draft) => ({ ...draft }),
    syncCompanyIntroSection: (_type, sections) => sections,
    switchView: () => {},
    render: () => {},
    alertUser: (message) => assert.fail(message)
  });

  await controller.approveDraft("draft_compact");

  assert.deepEqual(state.drafts, []);
  assert.equal(state.entries.some((item) => item.id === "entry_existing"), true);
  assert.equal(state.entries.some((item) => item.id === "entry_compact"), true);
  assert.equal(state.sources.some((item) => item.id === "source_existing"), true);
  assert.equal(state.sources.some((item) => item.id === "source_new"), true);
  assert.equal(state.pipeline[0].status, "已发布");
  assert.equal(state.serverInfo.version, "keep");
});

test("review action controller applies a compact failure patch before recovering a published draft", async () => {
  let state = {
    entries: [],
    drafts: [{ id: "draft_raced", title: "Raced", type: "公司", sections: {} }],
    sources: [],
    pipeline: []
  };
  let selectedEntryId = "";
  const reviewVm = createReviewVm({
    getDrafts: () => state.drafts,
    getEntries: () => state.entries,
    getSources: () => state.sources,
    getSelectedDraftId: () => "draft_raced",
    setSelectedDraftId: () => {}
  });
  const controller = createReviewActions({
    apiBase: "/",
    apiClient: { postJson: async () => ({
      ok: false,
      error: "Draft not found",
      statePatch: {
        version: 1,
        upsert: { entries: [{ id: "entry_raced", title: "Raced", type: "公司", status: "已发布" }] },
        remove: { drafts: ["draft_raced"] }
      }
    }) },
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: reviewVm,
    appViewModel: createAppVm(),
    readDraftForm: (draft) => ({ ...draft }),
    setSelectedEntryId: (id) => { selectedEntryId = id; },
    switchView: () => {},
    render: () => {},
    alertUser: (message) => assert.fail(message)
  });

  await controller.approveDraft("draft_raced");

  assert.equal(selectedEntryId, "entry_raced");
  assert.deepEqual(state.drafts, []);
});

test("review action controller merges compact auto-fix patches", async () => {
  let state = {
    entries: [{ id: "entry_existing" }],
    drafts: [
      { id: "draft_fix", title: "Before" },
      { id: "draft_other", title: "Other" }
    ],
    sources: [{ id: "source_fix", verified: "待确认" }],
    pipeline: []
  };
  let selectedDraftId = "draft_fix";
  const reviewVm = createReviewVm({
    getDrafts: () => state.drafts,
    getSources: () => state.sources,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });
  const controller = createReviewActions({
    apiBase: "/",
    apiClient: {
      postJson: async () => ({
        ok: true,
        statePatch: {
          version: 1,
          upsert: {
            drafts: [{ id: "draft_fix", title: "After" }],
            sources: [{ id: "source_fix", verified: "自动修复" }]
          }
        }
      })
    },
    getSelectedDraftId: () => selectedDraftId,
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: reviewVm,
    appViewModel: createAppVm(),
    render: () => {},
    alertUser: (message) => assert.fail(message)
  });

  await controller.autoFixSelectedDraft();

  assert.equal(state.drafts.find((item) => item.id === "draft_fix").title, "After");
  assert.equal(state.drafts.find((item) => item.id === "draft_other").title, "Other");
  assert.equal(state.sources[0].verified, "自动修复");
  assert.equal(state.entries[0].id, "entry_existing");
});

test("review action controller resolves person duplicate reviews through api", async () => {
  let state = {
    drafts: [],
    entries: [],
    sources: [],
    pipeline: [],
    personDuplicateReviewQueue: [{
      id: "person_a::person_b",
      left: { id: "person_a", title: "都大龙" },
      right: { id: "person_b", title: "都大龙" },
      decision: { confidence: 0.82, recommendedAction: "review" }
    }]
  };
  let selectedDraftId = "person_a::person_b";
  let rendered = false;
  const resolvedReviewIds = [];
  const reviewVm = createReviewVm({
    getDrafts: () => state.drafts,
    getPersonDuplicateReviewQueue: () => state.personDuplicateReviewQueue,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });
  const controller = createReviewActions({
    apiBase: "/",
    apiClient: {
      postJson: async (url, payload) => {
        assert.equal(url, "/api/person-duplicate-reviews/keep-separate");
        assert.equal(payload.reviewId, "person_a::person_b");
        return {
          ok: true,
          state: {
            ...state,
            personDuplicateReviewQueue: []
          }
        };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: reviewVm,
    appViewModel: createAppVm(),
    onPersonDuplicateReviewResolved: (reviewId) => resolvedReviewIds.push(reviewId),
    render: () => { rendered = true; },
    alertUser: (message) => assert.fail(message)
  });

  await controller.rejectPersonDuplicateReview("person_a::person_b");

  assert.deepEqual(state.personDuplicateReviewQueue, []);
  assert.deepEqual(resolvedReviewIds, ["person_a::person_b"]);
  assert.equal(selectedDraftId, "");
  assert.equal(rendered, true);
});
