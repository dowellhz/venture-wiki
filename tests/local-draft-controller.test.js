const assert = require("node:assert/strict");
const test = require("node:test");
const { create: createModel } = require("../frontend/local-draft-model.js");
const { create: createController } = require("../frontend/local-draft-controller.js");

test("local draft controller writes source draft and pipeline", () => {
  let state = { sources: [], drafts: [], pipeline: [] };
  let selectedDraftId = "";
  const model = createModel({
    templates: { 公司: ["简介", "投资领域"] },
    getCompanyTaxonomy: () => [{ level1: "AI", level2: ["AI 应用"] }],
    getDraftCount: () => state.drafts.length
  });
  const controller = createController({
    getState: () => state,
    setState: (next) => { state = next; },
    reviewViewModel: { selectDraft: (draftId) => { selectedDraftId = draftId; } },
    localDraftModel: model,
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-01-01T00:00:00.000Z"
  });

  const result = controller.createDraftFromMaterial({
    title: "资料.txt",
    text: "蓝海智能公司主营 AI 应用产品。",
    companyName: "蓝海智能",
    file: { name: "资料.txt" }
  }, "研究员", "网页上传");

  assert.equal(result.draft.id, "draft_1");
  assert.equal(selectedDraftId, "draft_1");
  assert.equal(state.sources[0].id, "src_1");
  assert.equal(state.drafts[0].title, "蓝海智能");
  assert.equal(state.pipeline[0].status, "待更新");
});
