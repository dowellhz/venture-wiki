const { assertTextFragment } = require("./helpers/text-assertions.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const { loadEntryDetailController } = require("./helpers/frontend-script-loader.js");

test("entry detail controller renders seeded person profile as readonly", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  let breadcrumbItems = [];
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (title, body) => `<p>${title}:${body}</p>`,
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "<div>版本面板</div>",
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
    entryReferenceCode: () => "P001",
    buildEntryToc: () => [],
    getState: () => ({
      entries: [{ id: "entry_company_analemma", type: "公司", title: "Analemma" }]
    })
  });

  const html = controller.renderEntryArticle({
    id: "person_seeded_1",
    title: "张三",
    type: "人物",
    status: "seeded",
    summary: "张三现任蓝海智能 CEO。",
    companyIntro: "张三现任蓝海智能 CEO。",
    personProfile: {
      dataStatus: "seeded",
      currentTitle: "CEO",
      currentCompanies: ["蓝海智能"],
      industryCategories: [{ level1: "AI", level2: "模型" }],
      companyRelations: [{ companyName: "蓝海智能", role: "CEO" }]
    },
    sections: {
      人物简介: "张三现任蓝海智能 CEO。",
      关联公司: "蓝海智能",
      行业分类: "AI / 模型",
      工作经历: "蓝海智能 · CEO · 当前任职",
      教育经历: "清华大学 · 本科",
      教育背景: "清华大学 · 本科",
      相关新闻: "蓝海智能：发布新一代模型平台。\n蓝海智能：完成重点客户交付。",
      发表观点: "蓝海智能：认为企业模型将走向行业化。\n蓝海智能：强调应用闭环。",
      风险与争议: "待核验"
    }
  }, Object.entries({
    人物简介: "张三现任蓝海智能 CEO。",
    关联公司: "蓝海智能",
    行业分类: "AI / 模型",
    工作经历: "蓝海智能 · CEO · 当前任职",
    教育经历: "清华大学 · 本科",
    教育背景: "清华大学 · 本科",
    相关新闻: "蓝海智能：发布新一代模型平台。\n蓝海智能：完成重点客户交付。",
    发表观点: "蓝海智能：认为企业模型将走向行业化。\n蓝海智能：强调应用闭环。",
    风险与争议: "待核验"
  }));

  assert.match(html, /person-profile-section/);
  assert.match(html, /CEO 种子/);
  assert.match(html, /data-promote-seeded-person="person_seeded_1"/);
  assert.doesNotMatch(html, /<h3>人物档案<\/h3>/);
  assert.doesNotMatch(html, /<h3>教育背景<\/h3>/);
  assert.match(html, /蓝海智能 · CEO/);
  assert.match(html, /person-company-relation-chip/);
  assert.match(html, /company-inline-icon/);
  assert.match(html, /AI \/ 模型/);
  assert.match(html, /<strong>新闻<\/strong>/);
  assert.match(html, /<strong>观点与成果<\/strong>/);
  assert.ok(html.indexOf("<strong>新闻</strong>") > html.indexOf("<strong>教育经历</strong>"));
  assert.ok(html.indexOf("<strong>观点与成果</strong>") > html.indexOf("<strong>教育经历</strong>"));
  assert.match(html, /person-profile-list/);
  assert.match(html, /蓝海智能：发布新一代模型平台。/);
  assert.match(html, /蓝海智能：强调应用闭环。/);
  assert.match(html, /风险与争议:待核验/);
  assert.doesNotMatch(html, /data-edit-entry/);
  assert.doesNotMatch(html, /data-delete-entry/);
  assert.doesNotMatch(html, /版本面板/);
  assert.equal(breadcrumbItems[1].restorePersonRoute, true);
});

test("entry detail controller hides company template body and links deduped person news", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => value,
    renderEntryInlineEdit: () => "",
    renderEntryFieldVersionPanel: () => "",
    renderEntryVersionPanel: () => "",
    renderEntryMainBody: () => "<div>公司模板正文</div>",
    renderEntryQaFloat: () => "",
    renderEntrySourceChips: () => "",
    renderCompanyAliasTags: () => "",
    formatCompanyAliasesForEdit: () => "",
    renderBreadcrumb: () => "",
    renderLiveEntryBanner: () => "",
    entryReferenceCode: () => "P001",
    buildEntryToc: () => []
  });

  const html = controller.renderEntryArticle({
    id: "person_1",
    title: "孙天祥",
    type: "人物",
    status: "已发布",
    summary: "孙天祥现任 Analemma 创始人兼 CEO。",
    companyIntro: "1. 一句话简介 孙天祥现任Analemma 创始人兼 CEO。\n2. 公司基本信息 公司名称：孙天祥",
    personProfile: {
      dataStatus: "enriched",
      currentTitle: "CEO",
      currentCompanies: ["Analemma"],
      industryCategories: [
        { level1: "AI", level2: "模型" },
        { level1: "公司名称 / Analemma 成立时间 / 2024年 CEO / 孙天祥", level2: "经营进展 / 产品已发布" }
      ],
      companyRelations: [{ companyName: "Analemma", role: "CEO" }]
    },
    personFacts: [
      {
        factType: "work_experience",
        status: "accepted",
        normalizedValue: { organization: "Analemma", role: "创始人兼 CEO", period: "当前任职", isCurrent: true }
      },
      {
        factType: "work_experience",
        status: "accepted",
        normalizedValue: { organization: "在新年之际，Analemma 将彻底揭秘完全由AI领衔的科研全流程", role: "2026年2月13日" }
      },
      {
        factType: "news",
        status: "accepted",
        normalizedValue: { title: "Analemma 发布 FARS 系统", url: "https://example.com/fars", sourceName: "机器之心" }
      },
      {
        factType: "news",
        status: "accepted",
        normalizedValue: { title: "Analemma 发布 FARS 系统", url: "https://example.com/fars?utm=1", sourceName: "机器之心" }
      },
      {
        factType: "opinion",
        status: "accepted",
        normalizedValue: { claim: "FARS 团队认为研究系统应遵循第一性原理", url: "https://example.com/opinion" }
      },
      {
        factType: "external_link",
        status: "accepted",
        normalizedValue: { label: "https://huacheng.gz-cmc.com/pages/2026/06/23/b9bf2cf09be548d48cc3c7b647c1e275.htm", url: "https://huacheng.gz-cmc.com/pages/2026/06/23/b9bf2cf09be548d48cc3c7b647c1e275.htm" }
      }
    ],
    evidence: [
      { id: "evidence_1", sourceType: "internal", sourceName: "公司条目：Analemma", title: "公司条目：Analemma / CEO", meta: { entryId: "entry_company_analemma" } },
      { id: "evidence_1b", sourceType: "internal", sourceName: "公司条目：Analemma", title: "公司条目：Analemma / foundingTeam", meta: { entryId: "entry_company_analemma" }, excerpt: "创始人兼 CEO Bogdan Analemma" },
      { id: "evidence_2", sourceType: "media", sourceName: "机器之心", title: "机器之心" }
    ],
    sections: {
      研究与成果: "FARS 团队认为研究系统应遵循第一性原理 · https://example.com/research",
      观点与成果: "FARS 团队认为研究系统应遵循第一性原理 · 原文：https://example.com/insight",
      "创业/项目经历": "Analemma 创业项目 · https://example.com/project",
      公开链接: "全球销量第一的AI玩具，如何用“无用”撬动情感价值？ · https://hub.baai.ac.cn/view/50395"
    }
  }, []);

  assert.doesNotMatch(html, /公司基本信息/);
  assert.doesNotMatch(html, /公司模板正文/);
  assert.match(html, /<strong>创始人兼 CEO<\/strong>/);
  assert.match(html, /<span>Analemma<\/span>/);
  assert.match(html, /AI \/ 模型/);
  assert.doesNotMatch(html, /公司名称 \/ Analemma/);
  assert.doesNotMatch(html, /科研全流程<\/strong>/);
  assert.doesNotMatch(html, /<strong>新闻<\/strong>/);
  assert.doesNotMatch(html, /<strong>观点<\/strong>/);
  assert.doesNotMatch(html, /<strong>创业\/项目经历<\/strong>/);
  assert.doesNotMatch(html, /<strong>研究与成果<\/strong>/);
  assert.doesNotMatch(html, /href="https:\/\/example.com\/fars"/);
  assert.doesNotMatch(html, /href="https:\/\/example.com\/opinion"/);
  assert.match(html, /href="https:\/\/example.com\/insight"/);
  assert.match(html, /title="原文"><span class="person-link-icon" aria-hidden="true">↗<\/span><\/a>/);
  assert.match(html, /href="https:\/\/example.com\/project"/);
  assert.match(html, /href="https:\/\/hub\.baai\.ac\.cn\/view\/50395"/);
  assert.match(html, /href="https:\/\/huacheng\.gz-cmc\.com\/pages\/2026\/06\/23\/b9bf2cf09be548d48cc3c7b647c1e275\.htm"/);
  assert.match(html, />huacheng\.gz-cmc\.com<\/span>/);
  assert.match(html, /<strong>来源证据<\/strong>/);
  assert.match(html, /data-entry="entry_company_analemma"/);
  assert.match(html, /person-company-evidence-chip/);
  assert.equal((html.match(/person-company-evidence-chip/g) || []).length, 1);
  assert.match(html, /company-inline-icon/);
  assert.ok(html.indexOf("<strong>来源证据</strong>") < html.indexOf("<strong>公开链接</strong>"));
  assert.match(html, /class="person-public-link"/);
  const publicLinksHtml = html.slice(html.indexOf("<strong>公开链接</strong>"));
  assertTextFragment(publicLinksHtml, "https://example.com/opinion", false);
  assertTextFragment(publicLinksHtml, "https://example.com/insight", false);
  assertTextFragment(publicLinksHtml, "https://example.com/fars", false);
  assert.doesNotMatch(html, /全球销量第一的AI玩具[^<]*https:\/\/hub\.baai\.ac\.cn/);
  assert.doesNotMatch(html, /<span>https:\/\/huacheng\.gz-cmc\.com/);
  assert.doesNotMatch(html, /FARS 团队认为研究系统应遵循第一性原理[^<]*https:\/\/example\.com\/research/);
  assert.equal((html.match(/Analemma 发布 FARS 系统/g) || []).length, 0);
});

test("entry detail controller sorts person work and education rows", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => value,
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
    entryReferenceCode: () => "P001",
    buildEntryToc: () => []
  });

  const html = controller.renderEntryArticle({
    id: "person_sort_1",
    title: "测试人物",
    type: "人物",
    status: "已发布",
    personProfile: { dataStatus: "enriched", currentTitle: "CEO", currentCompanies: ["当前公司"], companyRelations: [] },
    personFacts: [
      { factType: "work_experience", status: "accepted", normalizedValue: { organization: "旧公司", role: "工程师", period: "2018 - 2020" } },
      { factType: "current_role", status: "accepted", normalizedValue: { organization: "当前公司", role: "CEO", isCurrent: true, period: "当前任职" } },
      { factType: "education", status: "accepted", normalizedValue: { school: "本科大学", degree: "本科" } },
      { factType: "education", status: "accepted", normalizedValue: { school: "博士大学", degree: "博士" } },
      { factType: "education", status: "accepted", normalizedValue: { school: "研究大学", degree: "博士后" } },
      { factType: "education", status: "accepted", normalizedValue: { school: "硕士大学", degree: "硕士" } }
    ],
    sections: {}
  }, []);

  assert.ok(html.indexOf("当前公司") < html.indexOf("旧公司"));
  assert.ok(html.indexOf("博士大学") < html.indexOf("研究大学"));
  assert.ok(html.indexOf("博士大学") < html.indexOf("硕士大学"));
  assert.ok(html.indexOf("硕士大学") < html.indexOf("本科大学"));

  const timedHtml = controller.renderEntryArticle({
    id: "person_sort_2",
    title: "测试人物",
    type: "人物",
    status: "已发布",
    personProfile: { dataStatus: "enriched", currentTitle: "CEO", currentCompanies: ["当前公司"], companyRelations: [] },
    personFacts: [
      { factType: "education", status: "accepted", normalizedValue: { school: "本科大学", degree: "本科", period: "2018" } },
      { factType: "education", status: "accepted", normalizedValue: { school: "博士大学", degree: "博士", period: "2024" } },
      { factType: "education", status: "accepted", normalizedValue: { school: "硕士大学", degree: "硕士", period: "2020" } }
    ],
    sections: {}
  }, []);

  assert.ok(timedHtml.indexOf("博士大学") < timedHtml.indexOf("硕士大学"));
  assert.ok(timedHtml.indexOf("硕士大学") < timedHtml.indexOf("本科大学"));
});

test("entry detail controller uses structured person history json and ignores dirty education section text", () => {
  const context = { window: {} };
  loadEntryDetailController(context);
  const controller = context.window.WikiEntryDetailController.create({
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => value,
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
    entryReferenceCode: () => "P001",
    buildEntryToc: () => []
  });

  const html = controller.renderEntryArticle({
    id: "person_structured_history",
    title: "袁进辉",
    type: "人物",
    status: "已发布",
    personProfile: {
      dataStatus: "enriched",
      currentTitle: "CEO",
      currentCompanies: ["一流科技"],
      companyRelations: [],
      educationHistory: [{ school: "清华大学", degree: "博士", field: "计算机系工学" }],
      workHistory: [{ organization: "一流科技", role: "创始人兼 CEO", period: "当前任职", isCurrent: true }]
    },
    personFacts: [],
    sections: {
      教育经历: "年从清华大学 · 博士 · 计算机系工学",
      工作经历: "一流科技 · 创始人兼 CEO · 当前任职"
    }
  }, []);

  assert.match(html, /清华大学/);
  assert.match(html, /计算机系工学/);
  assert.match(html, /一流科技/);
  assert.doesNotMatch(html, /年从清华大学/);
});
