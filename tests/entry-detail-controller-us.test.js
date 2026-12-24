const assert = require("node:assert/strict");
const test = require("node:test");
const { loadEntryDetailController } = require("./helpers/frontend-script-loader.js");

test("entry detail uses US breadcrumb for US radar company entries", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  let breadcrumbItems = [];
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
    renderBreadcrumb: (items) => {
      breadcrumbItems = items;
      return "";
    },
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "C001",
    buildEntryToc: () => []
  });

  controller.renderEntryArticle({
    id: "entry_us_1",
    title: "Nebulock Inc.",
    type: "公司",
    summary: "AI threat hunting startup.",
    tags: ["公司", "US雷达"],
    sections: {}
  }, []);

  assert.equal(breadcrumbItems[0].label, "US");
  assert.equal(breadcrumbItems[0].restoreUsRoute, true);
  assert.equal(breadcrumbItems[0].restoreCompanyRoute, undefined);
  assert.equal(breadcrumbItems[1].label, "Nebulock Inc.");
});

test("entry detail uses US delete action for native US company entries", () => {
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
    entryReferenceCode: () => "US001",
    buildEntryToc: () => []
  });

  const html = controller.renderEntryArticle({
    id: "us_company_1",
    title: "Lama AI",
    type: "公司",
    status: "已发布",
    __usCompanyEntryLike: true,
    sections: {}
  }, []);

  assert.match(html, /data-us-company-delete="us_company_1"/);
  assert.doesNotMatch(html, /data-delete-entry="us_company_1"/);
});

test("entry detail hides legacy financing shareholder section for US company entries", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (title, body) => `<p>${title}:${body}</p>`,
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: (_entry, body) => `<div>${body}</div>`,
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "US001",
    buildEntryToc: () => []
  });

  const html = controller.renderEntryArticle({
    id: "entry_patronus",
    title: "Patronus AI",
    type: "公司",
    status: "已发布",
    tags: ["US", "US雷达"],
    companyIntro: "1. 一句话简介\nPatronus AI 是一家 AI 公司。\n\n11. 融资与股东\n| 时间 | 轮次 | 金额 |",
    sections: {}
  }, [
    ["融资与股东", "| 时间 | 轮次 | 金额 |"],
    ["本轮融资", "时间：2026-06-25；金额：$50M"]
  ]);

  assert.doesNotMatch(html, /融资与股东/);
  assert.doesNotMatch(html, /\| 时间 \| 轮次 \| 金额 \|/);
  assert.match(html, /本轮融资/);
  assert.match(html, /\$50M/);
});

test("entry detail keeps valid US sections in toc input while removing legacy intro duplicates", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  let tocSectionTitles = [];
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (title) => `<p>${title}</p>`,
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: (_entry, body) => `<div>${body}</div>`,
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "US001",
    buildEntryToc: (_entry, sectionEntries) => {
      tocSectionTitles = sectionEntries.map(([title]) => title);
      return [];
    }
  });

  controller.renderEntryArticle({
    id: "entry_orderful",
    title: "Orderful",
    type: "公司",
    status: "已发布",
    __usCompanyEntryLike: true,
    companyIntro: "Orderful 是一家供应链数据公司。",
    sections: {}
  }, [
    ["公司介绍", "重复介绍"],
    ["CEO", "重复 CEO"],
    ["观点", "重复观点"],
    ["公司定位", "重复定位"],
    ["公司简介", "重复简介"],
    ["创始团队", "重复团队"],
    ["商业模式", "重复商业模式"],
    ["投资领域", "重复投资领域"],
    ["行业地位", "重复行业地位"],
    ["核心业务", "重复核心业务"],
    ["产品与服务", "重复产品"],
    ["经营进展", "重复进展"],
    ["本轮融资", "$35M"],
    ["竞争对手", "待核验"],
    ["融资历史", "$35M"]
  ]);

  assert.deepEqual(tocSectionTitles, [
    "CEO", "观点", "公司定位", "公司简介", "创始团队", "商业模式", "投资领域", "行业地位", "核心业务",
    "产品与服务", "经营进展", "本轮融资", "竞争对手", "融资历史"
  ]);
});
