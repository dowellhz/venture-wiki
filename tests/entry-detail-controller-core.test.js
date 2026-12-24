const assert = require("node:assert/strict");
const test = require("node:test");
const { loadEntryDetailController } = require("./helpers/frontend-script-loader.js");

test("entry detail top actions show industry research template label", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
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
    buildEntryToc: () => []
  });

  const html = controller.renderEntryArticle({
    id: "entry_1",
    title: "隐式世界模型研究",
    type: "行业",
    status: "已发布",
    renderMode: "markdown",
    researchTemplate: "technical",
    companyIntro: "# 摘要\n正文"
  }, []);

  assert.match(html, /<span class="tag">技术研究<\/span>/);
  assert.doesNotMatch(html, /<span class="tag">行业<\/span>/);
  assert.match(html, /data-download-entry-pptx="entry_1"/);
});

test("entry detail marks markdown reports with stable type classes", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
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
    buildEntryToc: () => []
  });

  const industryHtml = controller.renderEntryArticle({
    id: "industry_1",
    title: "AI 行业研究",
    type: "行业",
    renderMode: "markdown",
    companyIntro: "# 摘要\n正文"
  }, []);
  const weeklyHtml = controller.renderEntryArticle({
    id: "weekly_1",
    title: "本周投融资速递",
    type: "速递",
    renderMode: "markdown",
    companyIntro: "# 摘要\n正文"
  }, []);
  const legacyWeeklyHtml = controller.renderEntryArticle({
    id: "weekly_legacy_1",
    title: "旧速递",
    type: "速递",
    companyIntro: "# 摘要\n正文"
  }, []);

  assert.match(industryHtml, /research-report-article entry-type-industry/);
  assert.match(weeklyHtml, /research-report-article entry-type-weekly/);
  assert.match(legacyWeeklyHtml, /research-report-article entry-type-weekly/);
  assert.match(legacyWeeklyHtml, /研究报告/);
});

test("entry detail renders section version and edit actions as accessible icon buttons", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: () => "<p>栏目内容</p>",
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
    entryReferenceCode: () => "R001",
    buildEntryToc: () => []
  });

  const html = controller.renderEntryArticle({
    id: "report_1",
    title: "测试条目",
    type: "其他",
    status: "已发布"
  }, [["核心内容", "正文"]]);

  assert.match(html, /class="entry-section-icon-button"/);
  assert.match(html, /aria-label="查看版本"/);
  assert.match(html, /aria-label="编辑本项"/);
  assert.match(html, /data-entry-field-versions="report_1"/);
  assert.match(html, /data-edit-entry-section="report_1"/);
  assert.doesNotMatch(html, /data-section-title="核心内容">版本/);
  assert.doesNotMatch(html, /data-section-title="核心内容">编辑本项/);
});

test("company detail renders investment analysis as the final grouped section", () => {
  const companyDetailSectionOrder = require("../shared/company-detail-section-order.js");
  const context = { window: { WikiCompanyDetailSectionOrder: companyDetailSectionOrder } };
  loadEntryDetailController(context);
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (_title, body) => `<p>${body}</p>`,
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
    companyView: {
      renderCompanyEvidenceSection: () => "",
      renderEntryTimelineSection: () => ""
    }
  });

  const html = controller.renderEntryArticle({
    id: "company_1",
    title: "测试公司",
    type: "公司",
    status: "已发布"
  }, [
    ["技术与产品壁垒", "壁垒"],
    ["近期动态", "动态"],
    ["竞争格局与差异化", "竞争"]
  ]);

  assert.match(html, /id="entry-section-group-investment-analysis"/);
  assert.equal((html.match(/>投资分析</g) || []).length, 1);
  assert.ok(html.indexOf("近期动态") < html.indexOf("投资分析"));
  assert.ok(html.indexOf("投资分析") < html.indexOf("竞争格局与差异化"));
  assert.ok(html.indexOf("竞争格局与差异化") < html.indexOf("技术与产品壁垒"));
});
