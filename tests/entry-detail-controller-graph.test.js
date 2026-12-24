const assert = require("node:assert/strict");
const test = require("node:test");
const { loadEntryDetailController } = require("./helpers/frontend-script-loader.js");

test("entry detail hydrates and renders industry research graph", async () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  let renderCount = 0;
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
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        assert.equal(url, "/api/research-graph/report?entryId=entry_1&depth=1");
        return {
          ok: true,
          nodes: [
            { id: "topic_1", type: "topic", label: "增材制造" },
            { id: "company_1", type: "company", label: "公司A", entryId: "entry_company" },
            { id: "source_1", type: "source", label: "Wohlers Report 2025", sourceId: "src_1", data: { url: "https://example.com/report" } },
            { id: "pending_1", type: "pending_reference", label: "待核验资料" }
          ],
          adjacentReports: [{ id: "report_2", type: "report", label: "相关报告", entryId: "entry_2" }]
        };
      }
    },
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "entry_1",
    renderEntryDetail: () => { renderCount += 1; }
  });

  const entry = {
    id: "entry_1",
    title: "3D打印行业研究",
    type: "行业",
    status: "已发布",
    renderMode: "markdown",
    companyIntro: "# 摘要\n正文"
  };
  const loadingHtml = controller.renderEntryArticle(entry, []);
  assert.match(loadingHtml, /正在加载研究关系/);

  await new Promise((resolve) => setTimeout(resolve, 0));
  const loadedHtml = controller.renderEntryArticle(entry, []);

  assert.equal(renderCount, 1);
  assert.match(loadedHtml, /相关研究/);
  assert.match(loadedHtml, /data-research-graph-canvas="research-graph-entry_1"/);
  assert.match(loadedHtml, /data-research-graph-payload="research-graph-entry_1"/);
  assert.match(loadedHtml, /data-research-graph-fit="research-graph-entry_1"/);
  assert.match(loadedHtml, /data-rebuild-research-graph="entry_1"/);
  assert.match(loadedHtml, /点击节点查看详情/);
  assert.match(loadedHtml, /增材制造/);
  assert.match(loadedHtml, /Wohlers Report 2025/);
  assert.match(loadedHtml, /待核验资料/);
  assert.match(loadedHtml, /data-entry="entry_2"/);
  assert.match(loadedHtml, /data-entry="entry_company"/);
});

test("entry detail controller rebuilds industry research graph through API", async () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  const calls = [];
  let renderCount = 0;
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
    apiBase: "http://localhost",
    apiClient: {
      postJson: async (url, body) => {
        calls.push({ url, body });
        return { ok: true, entryId: body.entryId };
      },
      requestJson: async (url) => {
        calls.push({ url });
        return {
          ok: true,
          nodes: [{ id: "metric_1", type: "metric", label: "市场规模约 120 亿元" }],
          adjacentReports: []
        };
      }
    },
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "entry_1",
    renderEntryDetail: () => { renderCount += 1; }
  });

  const result = await controller.rebuildResearchGraph("entry_1");

  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), { url: "/api/research-graph/rebuild", body: { entryId: "entry_1", actor: "当前用户" } });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])), { url: "/api/research-graph/report?entryId=entry_1&depth=1" });
  assert.equal(renderCount, 1);
});
