const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/review-view-model.js");

test("review view model selects pending card before drafts", () => {
  let selectedDraftId = "";
  const vm = create({
    getDrafts: () => [{ id: "draft_1", title: "草稿" }],
    getSources: () => [],
    getIngestPending: () => ({ id: "job_1", title: "处理中" }),
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  const model = vm.getReviewModel();
  assert.equal(model.kind, "pending");
  assert.equal(model.selectedDraftId, "job_1");
  assert.equal(selectedDraftId, "job_1");
  assert.deepEqual(model.visibleDrafts.map((draft) => draft.id), ["job_1", "draft_1"]);
});

test("review view model builds draft edit model with pages and sections", () => {
  let selectedDraftId = "draft_1";
  const vm = create({
    getDrafts: () => [{
      id: "draft_1",
      title: "蓝海储能",
      type: "公司",
      summary: "摘要",
      companyIntro: "公司正文",
      sections: { 公司简介: "旧简介", 核心业务: "业务" },
      sourceIds: ["source_1"]
    }],
    getSources: () => [{
      id: "source_1",
      publicPages: [
        { url: "https://example.com/a", title: "A", rawText: "可用正文内容超过二十字用于校验这里继续补充更多文字", searchSummary: "摘要" },
        { url: "https://example.com/a", title: "重复" }
      ]
    }],
    getIngestPending: () => null,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; },
    syncCompanyIntroSection: (_type, sections, companyIntro) => ({ ...sections, 公司简介: companyIntro.slice(0, 2) })
  });

  const model = vm.getReviewModel();
  assert.equal(model.kind, "draft");
  assert.equal(model.selectedDraftId, "draft_1");
  assert.equal(selectedDraftId, "draft_1");
  assert.deepEqual(Object.keys(model.draftSections), ["核心业务"]);
  assert.equal(model.draftPages.length, 1);
  assert.equal(model.draftPages[0].hasRawText, true);
});

test("review view model never replaces a missing routed draft with the first draft", () => {
  let selectedDraftId = "draft_from_inbox";
  const vm = create({
    getDrafts: () => [{ id: "draft_other", title: "另一条草稿" }],
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  const model = vm.getReviewModel();

  assert.equal(model.kind, "missing");
  assert.equal(model.selectedDraftId, "draft_from_inbox");
  assert.equal(selectedDraftId, "draft_from_inbox");
  assert.equal(model.draft, null);
});

test("review view model renders an explicitly selected person duplicate review", () => {
  let selectedDraftId = "person_a::person_b";
  const vm = create({
    getDrafts: () => [{ id: "draft_1", title: "普通草稿", type: "公司" }],
    getPersonDuplicateReviewQueue: () => [{
      id: "person_a::person_b",
      left: { id: "person_a", title: "都大龙" },
      right: { id: "person_b", title: "都大龙" },
      decision: { confidence: 0.82, recommendedAction: "review" }
    }],
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  const model = vm.getReviewModel();
  assert.equal(model.kind, "person_duplicate_review");
  assert.equal(model.review.id, "person_a::person_b");
  assert.deepEqual(model.visibleDrafts.map((item) => item.id), ["person_a::person_b", "draft_1"]);
  assert.equal(vm.selectExistingOrFirstVisibleItem("missing"), "");
});

test("review view model does not select an arbitrary persisted draft", () => {
  let selectedDraftId = "";
  const vm = create({
    getDrafts: () => [{ id: "draft_old", title: "不应自动打开的草稿" }],
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  const model = vm.getReviewModel();

  assert.equal(model.kind, "empty");
  assert.equal(model.selectedDraftId, "");
  assert.equal(selectedDraftId, "");
});

test("review view model clears a selection removed by lifecycle projection", () => {
  let selectedDraftId = "draft_archived";
  const vm = create({
    getDrafts: () => [{ id: "draft_active", title: "仍有效草稿" }],
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  assert.equal(vm.selectExistingOrClear(), "");
  assert.equal(selectedDraftId, "");
});

test("review view model selects first persisted draft after removal", () => {
  let selectedDraftId = "removed";
  let draftList = [
    { id: "draft_1", title: "草稿 1" },
    { id: "draft_2", title: "草稿 2" }
  ];
  const vm = create({
    getDrafts: () => draftList,
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  assert.equal(vm.selectExistingOrFirstDraft("draft_2"), "draft_2");
  assert.equal(selectedDraftId, "draft_2");

  draftList = [{ id: "draft_1", title: "草稿 1" }];
  assert.equal(vm.selectExistingOrFirstDraft("draft_2"), "draft_1");
  assert.equal(selectedDraftId, "draft_1");
  assert.equal(vm.getFirstDraftId(), "draft_1");
});

test("review view model exposes current selected persisted draft", () => {
  let selectedDraftId = "draft_2";
  const vm = create({
    getDrafts: () => [
      { id: "draft_1", title: "草稿 1" },
      { id: "draft_2", title: "草稿 2" }
    ],
    getSelectedDraftId: () => selectedDraftId,
    setSelectedDraftId: (next) => { selectedDraftId = next; }
  });

  assert.equal(vm.getSelectedDraft().title, "草稿 2");
  vm.selectFirstDraft();
  assert.equal(vm.getSelectedDraft().id, "draft_1");
});

test("review view model evaluates draft publish evidence from linked sources", () => {
  const draft = { id: "draft_1", sourceIds: ["source_1", "source_2", "source_3"] };
  const sources = [
    { id: "source_1", parsedText: "未解析到正文" },
    { id: "source_2", requireSourceVerification: true, publicPages: [{ rawText: "这段原始网页正文虽然很长但是需要核验所以不能作为直接证据" }] },
    { id: "source_3", publicPages: [{ rawText: "这是一段可用的网页正文内容，长度超过二十个字，可以作为发布证据。" }] }
  ];
  const vm = create({ getSources: () => sources });

  assert.equal(vm.hasDraftEvidence(draft), true);
  assert.equal(vm.getDraftSources(draft).length, 3);
});

test("review view model rejects drafts without usable source evidence", () => {
  const vm = create({
    getSources: () => [
      { id: "source_1", summary: "暂无可用信息" },
      { id: "source_2", parsedText: "未获得可用内容" }
    ]
  });

  assert.equal(vm.hasDraftEvidence({ id: "draft_1", sourceIds: ["source_1", "source_2"] }), false);
  assert.equal(vm.hasDraftEvidence({ id: "draft_2", sourceIds: [] }), false);
});

test("review view model matches published entries for deep research draft titles", () => {
  const vm = create({
    getEntries: () => [
      { id: "entry_1", title: "世界模型研究", type: "行业", status: "已发布" },
      { id: "entry_2", title: "世界模型研究", type: "公司", status: "已发布" },
      { id: "entry_3", title: "未发布行业", type: "行业", status: "草稿" }
    ]
  });

  assert.deepEqual(vm.normalizeDraftTitleCandidates("世界模型研究 行业 Deep Research.md"), [
    "世界模型研究 行业 Deep Research.md",
    "世界模型研究 行业 Deep Research",
    "世界模型研究",
    "世界模型研究 行业"
  ]);
  assert.equal(
    vm.findPublishedEntryForDraftTitle("行业", "世界模型研究 行业 Deep Research.md")?.id,
    "entry_1"
  );
  assert.equal(
    vm.findPublishedEntryForDraftTitle("行业", "未发布行业 Deep Research")?.id,
    undefined
  );
});

test("review view model builds approval plan for updating an existing entry", () => {
  const vm = create();
  const plan = vm.buildDraftApprovalPlan({
    draft: {
      id: "draft_1",
      title: "旧标题",
      type: "公司",
      summary: "旧摘要",
      companyIntro: "旧简介",
      sections: { 核心业务: "旧业务" },
      renderMode: "markdown",
      researchTemplate: "technical",
      researchPlan: { focus: "tech" },
      sourceIds: ["source_2"],
      tags: ["公司", "AI 草稿", "新增标签"]
    },
    existingEntry: {
      id: "entry_1",
      title: "蓝海储能",
      type: "公司",
      summary: "原摘要",
      companyIntro: "原简介",
      sections: { 公司简介: "原简介", 核心业务: "原业务" },
      sourceIds: ["source_1"],
      tags: ["公司", "存量标签"],
      versions: [{ at: "2026-01-01T00:00:00.000Z", by: "A", reason: "旧版本" }]
    },
    editedTitle: "蓝海储能",
    editedType: "公司",
    editedSummary: "新摘要",
    editedCompanyIntro: "新简介",
    sections: { 核心业务: "新业务" },
    approvedAt: "2026-06-24T01:00:00.000Z"
  });

  assert.equal(plan.action, "update");
  assert.equal(plan.hasManualEdit, true);
  assert.equal(plan.entry.summary, "新摘要");
  assert.equal(plan.entry.sections.公司简介, "原简介");
  assert.equal(plan.entry.sections.核心业务, "新业务");
  assert.deepEqual(plan.entry.sourceIds, ["source_1", "source_2"]);
  assert.deepEqual(plan.entry.tags, ["公司", "存量标签", "AI 草稿", "新增标签"]);
  assert.equal(plan.entry.versions[0].reason, "人工确认并编辑 AI 更新并更新条目");
});

test("review view model builds approval plan for publishing a new entry", () => {
  const vm = create();
  const plan = vm.buildDraftApprovalPlan({
    draft: {
      id: "draft_1",
      title: "具身智能",
      type: "行业",
      summary: "摘要",
      sections: { 摘要: "摘要" },
      sourceIds: ["source_1"],
      tags: ["行业", "AI 草稿", "网页上传"],
      createdAt: "2026-06-20T00:00:00.000Z"
    },
    editedTitle: "具身智能",
    editedType: "行业",
    editedSummary: "摘要",
    editedCompanyIntro: "摘要",
    sections: { 摘要: "摘要" },
    approvedAt: "2026-06-24T01:00:00.000Z",
    entryId: "entry_1",
    entryCreatedAt: "2026-06-20T00:00:00.000Z",
    currentYear: "2026"
  });

  assert.equal(plan.action, "create");
  assert.equal(plan.entry.id, "entry_1");
  assert.equal(plan.entry.watch, true);
  assert.deepEqual(plan.entry.tags, ["行业", "网页上传"]);
  assert.deepEqual(plan.entry.sourceIds, ["source_1"]);
  assert.equal(plan.entry.timeline[0].date, "2026");
  assert.equal(plan.entry.versions[0].reason, "人工确认并编辑 AI 更新并发布初版");
});

test("review view model marks approved draft sources and pipeline rows", () => {
  const vm = create();
  const draft = { id: "draft_1", sourceIds: ["source_1", "source_3"] };
  const sources = [
    { id: "source_1", title: "材料 A", usedBy: ["entry_old"], verified: "待确认" },
    { id: "source_2", title: "材料 B", usedBy: [], verified: "待确认" },
    { id: "source_3", title: "材料 C", usedBy: ["entry_1"], verified: "待确认" }
  ];
  const pipeline = [
    { id: "pipe_1", title: "材料 A", status: "待更新", stepsDone: 5 },
    { id: "pipe_2", title: "材料 B", status: "待更新", stepsDone: 5 },
    { id: "pipe_3", title: "材料 C", status: "待更新", stepsDone: 5 }
  ];

  const approvedSources = vm.markDraftSourcesApproved(sources, draft, "entry_1");
  assert.deepEqual(approvedSources[0].usedBy, ["entry_old", "entry_1"]);
  assert.equal(approvedSources[0].verified, "人工确认通过");
  assert.equal(approvedSources[1], sources[1]);
  assert.deepEqual(approvedSources[2].usedBy, ["entry_1"]);

  const approvedPipeline = vm.markDraftPipelinePublished(pipeline, approvedSources, draft);
  assert.equal(approvedPipeline[0].status, "已发布");
  assert.equal(approvedPipeline[0].stepsDone, 6);
  assert.equal(approvedPipeline[1], pipeline[1]);
  assert.equal(approvedPipeline[2].status, "已发布");
});

test("review view model marks rejected draft sources", () => {
  const vm = create();
  const draft = { id: "draft_1", sourceIds: ["source_1"] };
  const sources = [
    { id: "source_1", title: "材料 A", verified: "待确认" },
    { id: "source_2", title: "材料 B", verified: "待确认" }
  ];

  const rejectedSources = vm.markDraftSourcesRejected(sources, draft);
  assert.equal(rejectedSources[0].verified, "草稿已归档");
  assert.equal(rejectedSources[1], sources[1]);
});
