const assert = require("node:assert/strict");
const test = require("node:test");
const { loadEntryDetailController } = require("./helpers/frontend-script-loader.js");

test("entry detail hides sections that render to empty placeholder only", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  let tocSectionTitles = [];
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (title, body) => {
      if (title === "竞争对手") return `<div class="empty compact-empty">${body}</div>`;
      return `<p>${title}:${body}</p>`;
    },
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: () => "",
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "C001",
    buildEntryToc: (_entry, sectionEntries) => {
      tocSectionTitles = sectionEntries.map(([title]) => title);
      return sectionEntries.map(([title], index) => ({ label: title, id: `entry-section-${index + 1}` }));
    }
  });

  const html = controller.renderEntryArticle({
    id: "entry_company_1",
    title: "测试公司",
    type: "公司",
    status: "已发布",
    sections: {}
  }, [
    ["竞争对手", "暂无可确认内容"],
    ["经营进展", "完成 A 轮融资"]
  ]);

  assert.deepEqual(tocSectionTitles, ["经营进展"]);
  assert.doesNotMatch(html, /竞争对手/);
  assert.doesNotMatch(html, /暂无可确认内容/);
  assert.match(html, /经营进展/);
  assert.match(html, /完成 A 轮融资/);
});

test("entry detail can defer heavy company sections", () => {
  const context = { window: { setTimeout: (callback) => callback() } };
  loadEntryDetailController(context);
  let placeholder = {
    outerHTML: "",
    dataset: { entryId: "entry_1" }
  };
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: () => "",
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: () => "<div>正文</div>",
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "C001",
    buildEntryToc: () => [],
    documentRef: {
      querySelectorAll: (selector) => selector === '[data-deferred-entry-section="timeline"]' ? [placeholder] : []
    },
    scheduleDeferredRender: (callback) => callback()
  });
  const entry = { id: "entry_1", title: "蓝海智能", type: "公司", summary: "AI", timeline: [{ date: "2026", text: "完成融资" }] };

  const html = controller.renderEntryArticle(entry, [], { deferHeavySections: true });

  assert.match(html, /data-deferred-entry-section="company-evidence"/);
  assert.match(html, /data-deferred-entry-section="timeline"/);
  assert.doesNotMatch(html, /完成融资/);

  controller.hydrateDeferredEntrySections(entry);
  assert.match(placeholder.outerHTML, /id="entry-timeline"/);
  assert.match(placeholder.outerHTML, /完成融资/);
});

test("entry detail controller merges hydrated entry detail payload", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  let state = {
    entries: [{ id: "entry_1", title: "旧标题", __compact: true }],
    sources: [{ id: "src_1", title: "旧来源" }]
  };
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: () => "",
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: () => "",
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "C001",
    buildEntryToc: () => [],
    getState: () => state,
    setState: (next) => { state = next; }
  });

  controller.mergeEntryDetailPayload({
    entry: { id: "entry_1", title: "新标题" },
    sources: [{ id: "src_1", title: "新来源" }, { id: "src_2", title: "新增来源" }]
  });

  assert.equal(JSON.stringify(state.entries), JSON.stringify([{ id: "entry_1", title: "新标题" }]));
  assert.equal(JSON.stringify(state.sources), JSON.stringify([{ id: "src_1", title: "新来源" }, { id: "src_2", title: "新增来源" }]));
});

test("entry detail controller renders company evidence without inferring section relations", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  const sourceRow = {
    source: { id: "src_1", title: "蓝海智能官网" },
    ref: { sourceTitle: "蓝海智能官网", summary: "产品 业务" }
  };
  const mediaSourceRow = {
    source: { id: "src_2", title: "蓝海智能媒体报道" },
    ref: { sourceTitle: "蓝海智能媒体报道", summary: "团队 CEO" }
  };
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: () => "",
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: () => "<div>正文</div>",
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "C001",
    sourceReferenceCode: (_entry, source) => source?.id === "src_2" ? "S002" : "S001",
    sourceRowAnchor: (code) => `source-row-${code}`,
    buildEntryToc: () => [],
    entryDetailViewModel: {
      getCompanyEvidenceOverview: () => ({
        mode: "saved",
        fields: [{
          label: "产品服务",
          value: "智能诊疗平台",
          status: "single",
          reason: "单来源支撑",
          sourceRows: [sourceRow, mediaSourceRow]
        }, {
          label: "团队",
          status: "weak",
          reason: "证据不足",
          sourceRows: []
        }],
        gaps: [{ field: "团队", status: "weak", reason: "证据不足" }],
        metrics: { sourceCount: 1, pendingCount: 0, weakCount: 1 }
      })
    }
  });

  const html = controller.renderEntryArticle({
    id: "entry_1",
    title: "蓝海智能",
    type: "公司",
    status: "已发布",
    summary: "摘要",
    companyIntro: "介绍",
    peopleLinks: [{ personEntryId: "person_1", personName: "张三", role: "CEO", relationType: "current_role" }],
    timeline: []
  }, []);

  assert.match(html, /核心人员/);
  assert.match(html, /company-person-link-chip/);
  assert.match(html, /person-inline-icon/);
  assert.match(html, /data-entry="person_1"/);
  assert.match(html, /张三 · CEO/);
  assert.match(html, /证据与关系/);
  assert.match(html, /<details class="wiki-section company-evidence-section" id="entry-company-evidence">/);
  assert.match(html, /<summary class="company-evidence-toggle">/);
  assert.doesNotMatch(html, /<details[^>]*\sopen(?:\s|>)/);
  assert.match(html, /已保存证据/);
  assert.match(html, /字段 2/);
  assert.match(html, /来源 1/);
  assert.match(html, /证据不足 1/);
  assert.match(html, /产品服务/);
  assert.doesNotMatch(html, /字段结论|智能诊疗平台|证据摘录|蓝海智能发布智能诊疗平台/);
  assert.match(html, /单来源/);
  assert.match(html, /href="#source-row-S001"/);
  assert.match(html, /href="#source-row-S002"/);
  assert.match(html, /title="来源 S001">S001<\/a>/);
  assert.match(html, /title="来源 S002">S002<\/a>/);
  assert.match(html, />S001<\/a>/);
  assert.match(html, />S002<\/a>/);
  assert.doesNotMatch(html, /公司关系图|company-relation-graph-entry_1|company_detail/);
});

test("entry detail hydration retries after transient detail load failure", async () => {
  let now = 1000;
  let scheduled = null;
  const context = {
    window: {
      setTimeout: (callback, delay) => {
        scheduled = { callback, delay };
      }
    },
    Date: { now: () => now }
  };
  loadEntryDetailController(context);

  let status = "";
  let hydrateCalls = 0;
  let appState = {
    entries: [{ id: "entry_1", title: "阶跃星辰", type: "公司", __compact: true, sections: {} }],
    sources: []
  };
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: () => "",
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: () => "",
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "C001",
    buildEntryToc: () => [],
    apiBase: "http://127.0.0.1:1234",
    entryDetailRetryDelayMs: 1000,
    stateClient: {
      hydrateEntryDetail: async () => {
        hydrateCalls += 1;
        if (hydrateCalls === 1) return { ok: false, error: "unauthorized" };
        return {
          ok: true,
          entry: { id: "entry_1", title: "阶跃星辰", type: "公司", sections: { 近期动态: "已发布 Step 3.5 Flash。" } },
          sources: []
        };
      }
    },
    entryDetailViewModel: {
      shouldHydrateEntryDetail: () => true,
      getEntryHydrationStatus: () => status,
      setEntryHydrationStatus: (_entryId, value) => {
        status = value;
        return status;
      },
      storeEntryDetailPayload: (_entryId, payload) => {
        status = "loaded";
        return payload;
      },
      getCachedEntryDetail: () => null
    },
    getState: () => appState,
    setState: (next) => {
      appState = next;
    },
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "entry_1",
    renderEntryDetail: () => {},
    logger: { warn: () => {} }
  });

  await controller.hydrateEntryDetail("entry_1");
  assert.equal(status, "error");
  assert.equal(hydrateCalls, 1);
  assert.equal(scheduled?.delay, 1000);
  assert.equal(controller.ensureEntryDetailHydrated(appState.entries[0]), "error");
  assert.equal(hydrateCalls, 1);

  now = 2500;
  assert.equal(controller.ensureEntryDetailHydrated(appState.entries[0]), "loading");
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(status, "loaded");
  assert.equal(hydrateCalls, 2);
  assert.equal(appState.entries[0].sections.近期动态, "已发布 Step 3.5 Flash。");
});
