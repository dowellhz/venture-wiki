const assert = require("node:assert/strict");
const test = require("node:test");
require("../frontend/entry-edit-view.js");
const { create } = require("../frontend/entry-edit-controller.js");

test("entry editor groups the final investment analysis fields", () => {
  const view = global.WikiEntryEditView.create({
    escapeHtml: (value) => String(value || ""),
    formatEditorText: (value) => String(value || "")
  });
  const html = view.renderEntryEditorHtml({
    entry: { id: "entry_1", title: "测试公司", type: "公司" },
    entrySections: {
      技术与产品壁垒: "壁垒",
      近期动态: "动态",
      竞争格局与差异化: "竞争"
    },
    templates: { 公司: [] }
  });

  assert.equal((html.match(/>投资分析</g) || []).length, 1);
  assert.ok(html.indexOf("近期动态") < html.indexOf("投资分析"));
  assert.ok(html.indexOf("投资分析") < html.indexOf("竞争格局与差异化"));
  assert.ok(html.indexOf("竞争格局与差异化") < html.indexOf("技术与产品壁垒"));
});

test("entry edit controller saves inline summary patch through API", async () => {
  let state = {
    entries: [{
      id: "entry_1",
      type: "公司",
      title: "蓝海智能",
      summary: "旧摘要",
      sections: {},
      versions: []
    }]
  };
  let posted = null;
  const routeCalls = [];
  const relationRefreshes = [];
  let rendered = false;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { ok: true, state };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    appViewModel: {
      selectPublishedEntryRoute: (entryId, fallbackType) => routeCalls.push([entryId, fallbackType])
    },
    $: (selector) => selector === "[data-inline-entry-value]" ? { value: "新摘要" } : null,
    entryDetailViewModel: { cancelInlineEdit() {} },
    now: () => "2026-01-01T00:00:00.000Z",
    render: () => { rendered = true; },
    refreshEntryRelations: async (entry) => { relationRefreshes.push(entry.id); }
  });

  await controller.saveEntryInlineEdit("entry_1", "summary");

  assert.equal(state.entries[0].summary, "新摘要");
  assert.deepEqual(routeCalls, [["entry_1", "公司"]]);
  assert.equal(rendered, true);
  assert.equal(posted.route, "/api/entries/update");
  assert.deepEqual(posted.body.patch, { summary: "新摘要" });
  assert.equal(posted.body.reason, "单项编辑：摘要");
  assert.deepEqual(relationRefreshes, ["entry_1"]);
});

test("entry edit controller reads draft form sections", () => {
  const fields = [
    { dataset: { sectionTitle: "产品" }, value: "产品正文" },
    { dataset: { sectionTitle: "融资" }, value: "" }
  ];
  const controller = create({
    $: (selector) => ({
      "#draftTitleInput": { value: "新标题" },
      "#draftTypeInput": { value: "公司" },
      "#draftSummaryInput": { value: "新摘要" },
      "#draftCompanyIntroInput": { value: "新介绍" }
    })[selector] || null,
    $$: (selector) => selector === "[data-section-title]" ? fields : []
  });

  assert.deepEqual(controller.readDraftForm({
    title: "旧标题",
    type: "行业",
    summary: "旧摘要",
    sections: { 融资: "旧融资" }
  }), {
    title: "新标题",
    type: "公司",
    summary: "新摘要",
    companyIntro: "新介绍",
    sections: { 产品: "产品正文", 融资: "旧融资" }
  });
});

test("entry edit controller saves person intro through person profile", async () => {
  let state = {
    entries: [{
      id: "person_1",
      type: "人物",
      title: "张三",
      summary: "旧摘要",
      companyIntro: "旧公司字段",
      personProfile: { profileText: "旧人物档案" },
      sections: { 人物简介: "旧人物档案" },
      versions: []
    }]
  };
  let posted = null;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return { ok: true, state };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    $: (selector) => selector === "[data-inline-entry-value]" ? { value: "新人物档案" } : null,
    entryDetailViewModel: { cancelInlineEdit() {} },
    now: () => "2026-01-01T00:00:00.000Z",
    setSelectedEntryId: () => {},
    render: () => {}
  });

  await controller.saveEntryInlineEdit("person_1", "personIntro");

  assert.equal(state.entries[0].companyIntro, "");
  assert.equal(state.entries[0].personProfile.profileText, "新人物档案");
  assert.equal(state.entries[0].sections.人物简介, "新人物档案");
  assert.deepEqual(posted.body.patch, {
    personProfile: { profileText: "新人物档案" },
    companyIntro: "",
    sections: { 人物简介: "新人物档案" }
  });
  assert.equal(posted.body.reason, "单项编辑：人物档案");
});

test("entry edit controller saves US company inline edit through US endpoint", async () => {
  let state = {
    entries: [],
    usCompanyEntries: [{
      id: "us_omen",
      type: "公司",
      title: "Omen AI",
      summary: "旧摘要",
      sections: {},
      tags: ["US"],
      origin: "us_company_radar",
      __usCompanyEntryLike: true
    }]
  };
  let posted = null;
  let routeSelected = false;
  let refreshed = "";
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return {
          ok: true,
          detail: {
            company: { id: "us_omen" },
            entry: { ...state.usCompanyEntries[0], summary: body.patch.summary }
          }
        };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    appViewModel: {
      selectPublishedEntryRoute: () => { routeSelected = true; }
    },
    refreshUsCompanyDetail: async (companyId) => { refreshed = companyId; },
    $: (selector) => selector === "[data-inline-entry-value]" ? { value: "新摘要" } : null,
    entryDetailViewModel: { cancelInlineEdit() {} },
    now: () => "2026-01-01T00:00:00.000Z",
    render: () => {}
  });

  await controller.saveEntryInlineEdit("us_omen", "summary");

  assert.equal(posted.route, "/api/us-company/update");
  assert.deepEqual(posted.body, {
    companyId: "us_omen",
    patch: { summary: "新摘要" },
    actor: "当前用户",
    reason: "单项编辑：摘要"
  });
  assert.equal(routeSelected, false);
  assert.equal(refreshed, "us_omen");
  assert.equal(state.usCompanyEntries[0].summary, "新摘要");
});

test("entry edit controller mounts full rich editor for US company entries", () => {
  const state = {
    entries: [],
    usCompanyEntries: [{
      id: "us_omen",
      type: "公司",
      title: "Omen AI",
      summary: "摘要",
      companyIntro: "完整公司介绍",
      sections: { 公司简介: "简介", 融资历史: "融资" },
      tags: ["US"],
      origin: "us_company_radar",
      __usCompanyEntryLike: true
    }]
  };
  const rendered = [];
  const mounts = [];
  const controller = create({
    getState: () => state,
    templates: { 公司: {}, 人物: {} },
    syncCompanyIntroSection: (_type, sections, companyIntro) => ({ ...sections, 公司简介: companyIntro }),
    mountEntryCompanyIntroEditor: (value) => mounts.push(["intro", value]),
    mountEntrySectionEditors: () => mounts.push(["sections"]),
    bindEntryCompanyIntroSync: () => mounts.push(["sync"]),
    entryEditView: {
      renderEntryEditor(payload) {
        rendered.push(payload);
        return true;
      }
    }
  });

  controller.renderEntryEditor("us_omen");

  assert.equal(rendered.length, 1);
  assert.equal(rendered[0].entry.title, "Omen AI");
  assert.equal(rendered[0].entryBody, "完整公司介绍");
  assert.equal(rendered[0].entrySections.公司简介, "完整公司介绍");
  assert.deepEqual(mounts, [["sync"], ["intro", "完整公司介绍"], ["sections"]]);
});

test("entry edit controller matches US company by companyId alias", async () => {
  let state = {
    entries: [],
    usCompanyEntries: [{
      id: "entry_like_omen",
      entryId: "entry_like_omen",
      companyId: "us_omen",
      type: "公司",
      title: "Omen AI",
      summary: "旧摘要",
      sections: {},
      tags: ["US"],
      __usCompanyEntryLike: true
    }]
  };
  let posted = null;
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      async postJson(route, body) {
        posted = { route, body };
        return {
          ok: true,
          detail: {
            company: { id: "us_omen" },
            entry: { ...state.usCompanyEntries[0], summary: body.patch.summary }
          }
        };
      }
    },
    getState: () => state,
    setState: (next) => { state = next; },
    $: (selector) => selector === "[data-inline-entry-value]" ? { value: "新摘要" } : null,
    entryDetailViewModel: { cancelInlineEdit() {} },
    refreshUsCompanyDetail: async () => {},
    now: () => "2026-01-01T00:00:00.000Z",
    render: () => {}
  });

  await controller.saveEntryInlineEdit("us_omen", "summary");

  assert.equal(posted.route, "/api/us-company/update");
  assert.equal(posted.body.companyId, "us_omen");
  assert.deepEqual(posted.body.patch, { summary: "新摘要" });
});
