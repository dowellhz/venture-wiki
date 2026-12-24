const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-detail-view-model.js");

test("entry detail view model derives markdown report metadata from linked source", () => {
  let state = {
    entries: [{
      id: "entry_1",
      title: "具身智能",
      type: "行业",
      sourceIds: ["source_1"],
      sections: { 摘要: "内容" }
    }],
    sources: [{
      id: "source_1",
      type: "Open Deep Research",
      researchPlan: { engine: "open_deep_research", template: "commercial" }
    }]
  };
  let ui = { selectedEntryId: "entry_1", activeEntrySourceType: "all" };
  const vm = create({
    getState: () => state,
    getUiState: () => ui,
    setUiState: (next) => { ui = next; },
    entryDetailModel: {
      getVisibleEntrySections: (entry) => Object.entries(entry.sections || {})
    },
    buildEntrySourceRows: () => []
  });

  const detail = vm.getEntryDetailState();
  assert.equal(detail.entry.renderMode, "markdown");
  assert.equal(detail.entry.researchTemplate, "commercial");
  assert.deepEqual(detail.sectionEntries, [["摘要", "内容"]]);
});

test("entry detail view model builds source tabs and filtered rows", () => {
  const rows = [
    { source: { id: "s1", type: "员工上传资料" }, ref: { typeLabel: "员工上传资料" } },
    { source: { id: "s2", type: "互联网检索资料" }, ref: { typeLabel: "互联网检索资料" } },
    { source: { id: "s3", type: "互联网检索资料" }, ref: { typeLabel: "互联网检索资料" } }
  ];
  let ui = { selectedEntryId: "entry_1", activeEntrySourceType: "all" };
  const vm = create({
    getState: () => ({
      entries: [{ id: "entry_1", title: "蓝海智能", type: "公司", sourceIds: ["s1", "s2", "s3"] }],
      sources: [{ id: "s1" }, { id: "s2" }, { id: "s3" }]
    }),
    getUiState: () => ui,
    setUiState: (next) => { ui = next; },
    entryDetailModel: { getVisibleEntrySections: () => [] },
    buildEntrySourceRows: () => rows
  });

  const tabs = vm.getEntrySourceTabs(rows);
  assert.deepEqual(tabs.map((tab) => [tab.key, tab.count]), [
    ["all", 3],
    ["互联网检索资料", 2],
    ["员工上传资料", 1]
  ]);

  vm.setEntrySourceTypeFilter("互联网检索资料");
  assert.equal(ui.activeEntrySourceType, "互联网检索资料");
  assert.deepEqual(vm.getEntryDetailState().filteredSourceRows.map((row) => row.source.id), ["s2", "s3"]);
});

test("entry detail view model applies live field updates", () => {
  let pending = { companyName: "蓝海智能" };
  const vm = create({
    getState: () => ({
      entries: [{
        id: "entry_1",
        title: "蓝海智能",
        companyAliases: "BlueOcean",
        type: "公司",
        summary: "旧摘要",
        sections: { 产品: "旧产品" }
      }],
      sources: []
    }),
    getUiState: () => ({ selectedEntryId: "entry_1", activeEntrySourceType: "all" }),
    entryDetailModel: {
      getVisibleEntrySections: (entry) => Object.entries(entry.sections || {})
    },
    buildEntrySourceRows: () => [],
    normalizeCompanyLookupName: (value) => String(value || "").trim().toLowerCase(),
    parseCompanyAliases: (value) => String(value || "").split(",").filter(Boolean),
    getIngestPending: () => pending,
    now: () => "2026-06-24T00:00:00.000Z"
  });

  assert.equal(vm.applyLiveJobProgressEvents([
    { stage: "field-update", fieldKind: "summary", after: "新摘要" },
    { stage: "field-update", fieldKind: "section", field: "产品", after: "新产品" }
  ]), true);
  const detail = vm.getEntryDetailState();
  assert.equal(detail.entry.summary, "新摘要");
  assert.deepEqual(detail.sectionEntries, [["产品", "新产品"]]);
  assert.equal(vm.getLiveEntryUpdates("entry_1").length, 2);
  vm.clearLiveEntryUpdates();
  assert.equal(vm.getEntryDetailState().entry.summary, "旧摘要");
  pending = null;
});

test("entry detail view model owns inline edit target state", () => {
  const vm = create({
    getState: () => ({ entries: [], sources: [] }),
    getUiState: () => ({})
  });
  const entry = { id: "entry_1" };

  assert.equal(vm.getInlineEdit(), null);
  assert.equal(vm.isInlineEditTarget(entry, { kind: "summary" }), false);
  assert.deepEqual(vm.startFieldEdit("entry_1", "summary"), { entryId: "entry_1", kind: "summary" });
  assert.equal(vm.isInlineEditTarget(entry, { kind: "summary" }), true);
  assert.equal(vm.isInlineEditTarget(entry, { kind: "companyIntro" }), false);

  vm.startSectionEdit("entry_1", "产品");
  assert.equal(vm.isInlineEditTarget(entry, { kind: "section", title: "产品" }), true);
  assert.equal(vm.isInlineEditTarget(entry, { kind: "section", title: "团队" }), false);

  vm.cancelInlineEdit();
  assert.equal(vm.getInlineEdit(), null);
  assert.equal(vm.isInlineEditTarget(entry, { kind: "section", title: "产品" }), false);
});

test("entry detail view model owns hydration status and cache", () => {
  const vm = create({
    getState: () => ({ entries: [], sources: [] }),
    getUiState: () => ({})
  });
  const entry = { id: "entry_1", sourceIds: ["source_1"] };

  assert.equal(vm.shouldHydrateEntryDetail(entry, new Set(["source_1"]), true), false);
  assert.equal(vm.shouldHydrateEntryDetail(entry, new Set(), true), true);
  assert.equal(vm.shouldHydrateEntryDetail({ ...entry, __compact: true }, new Set(["source_1"]), true), true);
  assert.equal(vm.shouldHydrateEntryDetail(entry, new Set(), false), false);

  assert.equal(vm.getEntryHydrationStatus("entry_1"), "");
  assert.equal(vm.setEntryHydrationStatus("entry_1", "loading"), "loading");
  assert.equal(vm.getEntryHydrationStatus("entry_1"), "loading");
  assert.equal(vm.getEntryHydrationResource("entry_1").status, "loading");

  const payload = { ok: true, entry: { id: "entry_1", title: "蓝海智能" }, sources: [] };
  assert.equal(vm.storeEntryDetailPayload("entry_1", payload), payload);
  assert.equal(vm.getEntryHydrationStatus("entry_1"), "loaded");
  assert.equal(vm.getEntryHydrationResource("entry_1").status, "ready");
  assert.equal(vm.getCachedEntryDetail("entry_1"), payload);
  assert.equal(vm.shouldHydrateEntryDetail(entry, new Set(), true), false);
  assert.equal(vm.shouldHydrateEntryDetail({ ...entry, __compact: true }, new Set(), true), false);
});

test("entry detail view model ignores stale hydration responses", () => {
  const vm = create({
    getState: () => ({ entries: [], sources: [] }),
    getUiState: () => ({})
  });

  const first = vm.beginEntryHydration("entry_1");
  const second = vm.beginEntryHydration("entry_1");
  vm.resolveEntryHydration("entry_1", { ok: true, entry: { id: "entry_1", title: "旧" } }, first.requestId);

  assert.equal(vm.isCurrentEntryHydrationRequest("entry_1", first.requestId), false);
  assert.equal(vm.isCurrentEntryHydrationRequest("entry_1", second.requestId), true);
  assert.equal(vm.getCachedEntryDetail("entry_1"), null);

  vm.resolveEntryHydration("entry_1", { ok: true, entry: { id: "entry_1", title: "新" } }, second.requestId);
  assert.equal(vm.getCachedEntryDetail("entry_1").entry.title, "新");
});

test("entry detail view model hydrates when cached detail is older than compact entry", () => {
  const vm = create({
    getState: () => ({ entries: [], sources: [] }),
    getUiState: () => ({})
  });
  const payload = {
    ok: true,
    entry: { id: "person_1", title: "孙天祥", type: "人物", updatedAt: "2026-06-26T00:00:00.000Z" },
    sources: []
  };
  vm.storeEntryDetailPayload("person_1", payload);

  assert.equal(vm.shouldHydrateEntryDetail({
    id: "person_1",
    title: "孙天祥",
    type: "人物",
    updatedAt: "2026-06-27T00:00:00.000Z",
    __compact: true
  }, new Set(), true), true);
});

test("entry detail view model owns pending source urls and dirty source state", () => {
  const vm = create({
    getState: () => ({ entries: [], sources: [] }),
    getUiState: () => ({})
  });

  assert.deepEqual(vm.getPendingSourceUrls("entry_1"), []);
  assert.deepEqual(vm.setPendingSourceUrls("entry_1", [" https://a.example ", "", "https://a.example", "https://b.example"]), [
    "https://a.example",
    "https://b.example"
  ]);
  assert.deepEqual(vm.getPendingSourceUrls("entry_1"), ["https://a.example", "https://b.example"]);
  vm.clearPendingSourceUrls("entry_1");
  assert.deepEqual(vm.getPendingSourceUrls("entry_1"), []);

  assert.equal(vm.isSourceDirty("entry_1"), false);
  vm.markSourceDirty("entry_1");
  assert.equal(vm.isSourceDirty("entry_1"), true);
  vm.clearSourceDirty("entry_1");
  assert.equal(vm.isSourceDirty("entry_1"), false);
});

test("entry detail view model owns deferred render flag", () => {
  const vm = create({
    getState: () => ({ entries: [], sources: [] }),
    getUiState: () => ({})
  });

  assert.equal(vm.getDeferredRender(), false);
  assert.equal(vm.setDeferredRender(true), true);
  assert.equal(vm.getDeferredRender(), true);
  assert.equal(vm.setDeferredRender(false), false);
});
