const assert = require("node:assert/strict");
const test = require("node:test");
const personFactFactory = require("../person/model/person-fact-model.js");
const { create } = require("../frontend/entry-action-controller.js");

test("entry action controller deletes local entry and clears radar links", async () => {
  let state = {
    entries: [{ id: "entry_1", type: "公司", title: "蓝海智能" }],
    sources: [{ id: "src_1", usedBy: ["entry_1", "entry_2"] }],
    financingRadar: {
      candidates: [{ entryId: "entry_1", entryTitle: "蓝海智能", autoIngestEntryId: "entry_1", autoIngestStatus: "succeeded" }]
    }
  };
  const routeCalls = [];
  let switched = "";
  const controller = create({
    getState: () => state,
    setState: (next) => { state = next; },
    appViewModel: {
      getBackendAvailable: () => true,
      setBackendAvailable() {},
      selectCompanyDirectoryRoute: (route) => routeCalls.push(["companyDirectory", route]),
      selectWikiTypeRoute: (type, route) => routeCalls.push(["typeDirectory", type, route])
    },
    confirmUser: () => true,
    switchView: (view) => { switched = view; },
    render: () => {}
  });

  await controller.deleteEntry("entry_1");

  assert.deepEqual(state.entries, []);
  assert.deepEqual(state.sources[0].usedBy, ["entry_2"]);
  assert.deepEqual(state.financingRadar.candidates[0], {
    entryId: "",
    entryTitle: "",
    autoIngestEntryId: "",
    autoIngestStatus: ""
  });
  assert.deepEqual(routeCalls, [["companyDirectory", { page: 1 }]]);
  assert.equal(switched, "wiki");
});

test("entry action controller creates manual entry from form", () => {
  let state = { entries: [] };
  const elements = {
    "#entryTitleInput": { value: "蓝海智能" },
    "#entryTypeInput": { value: "公司" },
    "#entrySummaryInput": { value: "公司摘要" },
    "#entryDialog": { closed: false, close() { this.closed = true; } },
    "#entryForm": { resetCalled: false, reset() { this.resetCalled = true; } }
  };
  const routeCalls = [];
  const controller = create({
    $: (selector) => elements[selector] || null,
    getState: () => state,
    setState: (next) => { state = next; },
    appViewModel: {
      getBackendAvailable: () => true,
      selectPublishedEntryRoute: (entryId, fallbackType) => routeCalls.push([entryId, fallbackType])
    },
    id: (prefix) => `${prefix}_1`,
    now: () => "2026-01-01T00:00:00.000Z",
    buildSections: () => ({ 简介: "公司摘要" }),
    switchView: () => {},
    render: () => {}
  });

  controller.createManualEntry({ preventDefault() {} });

  assert.equal(state.entries[0].id, "entry_1");
  assert.equal(state.entries[0].companyIntro, "公司摘要");
  assert.deepEqual(state.entries[0].sections, { 简介: "公司摘要" });
  assert.deepEqual(routeCalls, [["entry_1", "公司"]]);
  assert.equal(elements["#entryDialog"].closed, true);
  assert.equal(elements["#entryForm"].resetCalled, true);
});

test("entry action controller promotes seeded person locally", async () => {
  let state = { entries: [] };
  const personFactModel = personFactFactory.create({
    now: () => "2026-01-01T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_").replace(/\W+/g, "_")}`
  });
  const evidence = [personFactModel.normalizeEvidence({
    id: "evidence_1",
    sourceType: "internal",
    sourceName: "公司条目：蓝海智能",
    title: "CEO",
    excerpt: "蓝海智能 CEO：张三"
  })];
  const personFacts = [personFactModel.buildFact({
    personId: "person_seeded_1",
    factType: "current_role",
    status: "accepted",
    value: { organization: "蓝海智能", role: "CEO", isCurrent: true, summary: "张三现任蓝海智能 CEO。" },
    evidenceIds: ["evidence_1"]
  })];
  const displayEntry = {
    id: "person_seeded_1",
    type: "人物",
    title: "张三",
    status: "seeded",
    summary: "张三现任蓝海智能 CEO。",
    companyIntro: "",
    tags: ["人物", "CEO", "seeded"],
    personProfile: { dataStatus: "seeded", profileText: "张三现任蓝海智能 CEO。", currentTitle: "CEO", currentCompanies: ["蓝海智能"] },
    evidence,
    personFacts,
    sections: { 人物简介: "张三现任蓝海智能 CEO。" }
  };
  const routeCalls = [];
  let saved = false;
  const controller = create({
    getState: () => state,
    getDisplayState: () => ({ entries: [displayEntry] }),
    setState: (next) => { state = next; },
    appViewModel: {
      getBackendAvailable: () => true,
      selectPublishedEntryRoute: (entryId, fallbackType) => routeCalls.push([entryId, fallbackType])
    },
    saveState: () => { saved = true; },
    personFactModel,
    now: () => "2026-01-01T00:00:00.000Z",
    switchView: () => {},
    render: () => {}
  });

  await controller.promoteSeededPerson("person_seeded_1");

  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].id, "person_seeded_1");
  assert.equal(state.entries[0].status, "草稿");
  assert.equal(state.entries[0].personProfile.dataStatus, "enriched");
  assert.equal(state.entries[0].personProfile.profileText, "张三现任蓝海智能 CEO。");
  assert.equal(state.entries[0].companyIntro, "");
  assert.equal(state.entries[0].evidence.length, 1);
  assert.equal(state.entries[0].personFacts.length, 1);
  assert.equal(state.entries[0].sections.当前身份, "蓝海智能 · CEO · 当前任职");
  assert.equal(state.entries[0].sections.教育经历, "待补充");
  assert.equal(state.entries[0].sections.外部链接, "待补充");
  assert.deepEqual(state.entries[0].tags, ["人物", "CEO", "正式人物", "待完善"]);
  assert.deepEqual(routeCalls, [["person_seeded_1", "人物"]]);
  assert.equal(saved, true);
});

test("entry action controller promotes seeded person through api", async () => {
  let state = { entries: [] };
  const displayEntry = {
    id: "person_seeded_2",
    type: "人物",
    title: "李四",
    status: "seeded",
    summary: "李四现任深蓝应用 CEO。",
    personProfile: { dataStatus: "seeded" },
    sections: {}
  };
  let posted = null;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { ok: true, state: { entries: [{ id: body.entry.id, type: "人物", title: body.entry.title }] } };
      }
    },
    getState: () => state,
    getDisplayState: () => ({ entries: [displayEntry] }),
    setState: (next) => { state = next; },
    appViewModel: {
      getBackendAvailable: () => true,
      setBackendAvailable() {},
      selectPublishedEntryRoute: () => {}
    },
    now: () => "2026-01-01T00:00:00.000Z",
    setSelectedEntryId: () => {},
    setWikiDirectoryType: () => {},
    switchView: () => {},
    render: () => {}
  });

  await controller.promoteSeededPerson("person_seeded_2");

  assert.equal(posted.route, "/api/entries/create");
  assert.equal(posted.body.entry.status, "草稿");
  assert.equal(posted.body.entry.personProfile.dataStatus, "enriched");
  assert.equal(posted.body.entry.companyIntro, "");
  assert.equal(state.entries[0].id, "person_seeded_2");
});

test("entry action controller creates PPT task and downloads when ready", async () => {
  let navigated = "";
  const controller = create({
    getState: () => ({ entries: [{ id: "entry_1" }] }),
    appViewModel: { getBackendAvailable: () => true },
    apiClient: {
      requestJson: async (route, options = {}) => {
        if (options.method === "POST") return { ok: true, ready: false };
        assert.match(route, /\/api\/entries\/pptx\/status/);
        return { ok: true, status: "ready" };
      }
    },
    alertUser: () => {},
    apiPath: (path) => `http://localhost:1234${path}`,
    navigateTo: (href) => { navigated = href; }
  });

  controller.downloadEntryPdf("entry_1");

  assert.equal(navigated, "http://localhost:1234/api/entries/pdf?entryId=entry_1");

  await controller.downloadEntryPptx("entry_1");

  assert.equal(navigated, "http://localhost:1234/api/entries/pptx?entryId=entry_1");
});
