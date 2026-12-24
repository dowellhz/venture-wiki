const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/app-us-company-bridge.js");

test("app US company bridge renders directory and hydrates deferred detail sections", () => {
  let renderOptions = null;
  let hydratedEntry = null;
  const bridge = create({
    usCompanyModule: {
      renderDirectoryView: (options) => {
        renderOptions = options;
        return "rendered";
      },
      viewModel: {
        getRenderState: () => ({
          selectedCompanyDetail: { entry: { id: "us_1", sections: { 公司简介: "简介" } } },
          selectedCompanyLoading: false,
          selectedCompanyError: ""
        })
      }
    },
    entryDetailController: {
      renderEntryArticle: (entry, sections, options) => `${entry.id}:${sections.length}:${options.deferHeavySections}`,
      hydrateDeferredEntrySections: (entry) => { hydratedEntry = entry; }
    },
    escapeHtml: (value) => String(value || ""),
    formatAuditTime: (value) => value,
    formatRichText: (value) => value,
    categoryIcon: () => "",
    renderBreadcrumb: () => "",
    mountInlineEntryEditor: () => {}
  });

  assert.equal(bridge.renderDirectory(), "rendered");
  assert.equal(renderOptions.renderUsCompanyEntryArticle({ id: "us_1", sections: { 公司简介: "简介" } }), "us_1:1:true");
  assert.equal(hydratedEntry.id, "us_1");
});

test("app US company bridge filters placeholder-only detail sections", () => {
  let renderedSections = [];
  const bridge = create({
    usCompanyModule: {},
    entryDetailModel: {
      getVisibleEntrySections: (entry) => Object.entries(entry.sections || {}).filter(([, value]) => !String(value || "").includes("暂无可确认内容"))
    },
    entryDetailController: {
      renderEntryArticle: (_entry, sections) => {
        renderedSections = sections;
        return "rendered";
      }
    }
  });

  assert.equal(bridge.renderUsCompanyEntryArticle({
    id: "us_1",
    type: "公司",
    sections: {
      产品与服务: "提供动力系统。",
      观点: "暂无可确认内容",
      竞争对手: "暂无可确认内容"
    }
  }), "rendered");
  assert.deepEqual(renderedSections, [["产品与服务", "提供动力系统。"]]);
});

test("app US company bridge passes open detail options through", () => {
  const calls = [];
  const bridge = create({
    usCompanyModule: {
      openCompanyDetail: (companyId, options = {}) => calls.push([companyId, options])
    }
  });

  bridge.openDetail("us_acme_ai", { loadingCompanyTitle: "Acme AI" });

  assert.deepEqual(calls, [["us_acme_ai", { loadingCompanyTitle: "Acme AI" }]]);
});

test("app US company bridge merges native detail payload into lightweight state", () => {
  let state = {
    sources: [{ id: "source_old", title: "Old" }],
    usCompanyEntries: [{ id: "us_old", companyId: "us_old" }]
  };
  const bridge = create({
    getState: () => state,
    setState: (next) => { state = next; },
    usCompanyModule: {},
    entryDetailController: {}
  });

  bridge.mergeDetailPayload({
    company: { id: "us_new" },
    entry: { id: "entry_new", title: "New AI" },
    sources: [{ id: "source_new", title: "New" }]
  });

  assert.deepEqual(state.sources.map((source) => source.id), ["source_old", "source_new"]);
  assert.equal(state.usCompanyEntries[0].id, "entry_new");
  assert.equal(state.usCompanyEntries[0].companyId, "us_new");
  assert.equal(state.usCompanyEntries[0].usCompanyNative, true);
  assert.equal(state.usCompanyEntries[0].__usCompanyEntryLike, true);
});
