const test = require("node:test");
const assert = require("node:assert/strict");

const reviewRenderApi = require("../frontend/app-review-render-controller.js");

function createController(overrides = {}) {
  const calls = [];
  let selectedDraftId = "draft_1";
  const state = {
    sources: [{ id: "src_1" }],
    drafts: [{ id: "draft_1", companyIntro: "公司介绍", summary: "摘要" }],
    lintExecutions: [{ id: "lint_1" }]
  };
  const controller = reviewRenderApi.create({
    query: () => null,
    templates: { 公司: [] },
    getState: () => state,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => {
      calls.push(["setSelectedDraftId", next]);
      selectedDraftId = next;
    },
    ingestViewModel: { getPending: () => null },
    reviewViewModel: { getReviewModel: () => ({ kind: "draft" }) },
    richTextEditorController: {
      mountDraftCompanyIntroEditor: (value) => calls.push(["mountIntro", value]),
      mountDraftSectionEditors: () => calls.push(["mountSections"]),
      bindCompanyIntroSync: () => calls.push(["bindIntro"])
    },
    syncCompanyIntroSection: (_type, sections) => sections || {},
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    formatEditorText: (value) => String(value || ""),
    excerpt: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || ""),
    getAuditEvents: () => [{ id: "audit_1" }],
    reviewView: {
      renderDraftsView: (input) => {
        calls.push(["render", input]);
        return "draft_1";
      }
    },
    ...overrides
  });
  return { controller, calls };
}

test("app review render controller renders drafts and mounts draft editors", () => {
  const hydrateCalls = [];
  const { controller, calls } = createController({
    reviewInboxController: {
      render: () => {},
      hydrate: (options) => {
        hydrateCalls.push(options);
        return Promise.resolve();
      }
    }
  });

  controller.renderDrafts();

  assert.equal(calls[0][0], "render");
  assert.equal(calls[0][1].selectedDraftId, "draft_1");
  assert.deepEqual(calls[0][1].auditEvents, [{ id: "audit_1" }]);
  assert.deepEqual(calls.slice(1), [
    ["setSelectedDraftId", "draft_1"],
    ["mountIntro", "公司介绍"],
    ["mountSections"],
    ["bindIntro"]
  ]);
  assert.deepEqual(hydrateCalls, [{ force: true }]);
});

test("app review render controller normalizes empty changed draft id", () => {
  const { controller, calls } = createController({
    reviewView: {
      renderDraftsView: () => ""
    }
  });

  controller.renderDrafts();

  assert.deepEqual(calls, [
    ["setSelectedDraftId", ""],
    ["setSelectedDraftId", ""]
  ]);
});

test("app review render controller hydrates the exact compact draft before showing editors", async () => {
  let selectedDraftId = "draft_target";
  let state = {
    drafts: [
      { id: "draft_other", title: "错误草稿", companyIntro: "不应展示" },
      { id: "draft_target", title: "目标草稿", summary: "轻量摘要", __compact: true }
    ],
    sources: []
  };
  const renderedKinds = [];
  const mounted = [];
  const controller = reviewRenderApi.create({
    getState: () => state,
    setState: (next) => { state = next; },
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; },
    stateClient: {
      hydrateDraftDetail: async (draftId) => ({
        ok: true,
        draft: { id: draftId, title: "目标草稿", companyIntro: "完整目标正文", sourceIds: ["src_target"] },
        sources: [{ id: "src_target", title: "目标来源" }]
      })
    },
    ingestViewModel: { getPending: () => null },
    reviewViewModel: {
      getReviewModel: () => {
        const draft = state.drafts.find((item) => item.id === selectedDraftId) || null;
        return { kind: draft ? "draft" : "missing", selectedDraftId, draft, visibleDrafts: state.drafts };
      }
    },
    richTextEditorController: {
      mountDraftCompanyIntroEditor: (value) => mounted.push(value),
      mountDraftSectionEditors: () => {},
      bindCompanyIntroSync: () => {}
    },
    reviewView: {
      renderDraftsView: ({ reviewModel }) => {
        renderedKinds.push(reviewModel.kind);
        return reviewModel.selectedDraftId;
      }
    }
  });

  controller.renderDrafts();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(renderedKinds, ["draft_detail_loading", "draft"]);
  assert.equal(selectedDraftId, "draft_target");
  assert.equal(state.drafts.find((item) => item.id === "draft_other").companyIntro, "不应展示");
  assert.equal(state.drafts.find((item) => item.id === "draft_target").companyIntro, "完整目标正文");
  assert.deepEqual(state.sources.map((source) => source.id), ["src_target"]);
  assert.deepEqual(mounted, ["完整目标正文"]);
});
