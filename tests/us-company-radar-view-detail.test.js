const { assertTextFragment } = require("./helpers/text-assertions.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { formatUsCompanyBasicInfoValue, renderUsCompanyDirectoryView, renderUsCompanyRadarView } = require("../frontend/us-company/view.js");

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

test("US company basic info renders website and product links as anchors", () => {
  const html = formatUsCompanyBasicInfoValue("官网 / 产品链接", "generalistai.com https://generalistai.com/about", escapeHtml);

  assert.match(html, /<a href="https:\/\/generalistai\.com" target="_blank" rel="noopener noreferrer">generalistai\.com<\/a>/);
  assert.match(html, /<a href="https:\/\/generalistai\.com\/about" target="_blank" rel="noopener noreferrer">https:\/\/generalistai\.com\/about<\/a>/);
});

test("US company directory opens native US companies through US detail route", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryLayout: "list",
    status: {
      directoryItems: [{
        id: "entry:native",
        nameEn: "Native AI",
        status: "published_new",
        publishedUsCompanyId: "us_native_ai",
        updatedAt: "2026-06-30"
      }]
    }
  });

  assert.match(root.innerHTML, /data-us-company="us_native_ai"/);
  assert.match(root.innerHTML, /data-us-company-title="Native AI"/);
  assert.doesNotMatch(root.innerHTML, /us-company-list-row/);
  assert.doesNotMatch(root.innerHTML, /data-entry="us_native_ai"/);
});

test("US company directory renders native company detail through shared entry renderer", () => {
  const root = { innerHTML: "" };
  let genericRendererCalled = false;
  let renderedEntry = null;
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    formatRichText: (value) => String(value || "").replace(/\n/g, "<br>"),
    renderUsCompanyEntryArticle: (entry) => {
      genericRendererCalled = true;
      renderedEntry = entry;
      return `<article class="wiki-article shared-company-detail"><button data-download-entry-pdf="${escapeHtml(entry.id)}">下载 PDF</button>${escapeHtml(entry.title)}</article>`;
    },
    selectedCompanyDetail: {
      company: {
        id: "us_native_ai",
        title: "Native AI",
        summary: "Native AI 是一家美国创业公司。",
        fundingRound: "Seed",
        fundingAmount: "$12M",
        investors: "Example Ventures",
        fundingDate: "2026-06-30"
      },
      entry: {
        id: "us_native_ai",
        type: "公司",
        title: "Native AI",
        summary: "Native AI 是一家美国创业公司。",
        companyIntro: "Native AI 是一家美国创业公司。\n\n本轮融资：时间：2026-06-30；轮次：Seed；金额：$12M；投资方：Example Ventures",
        companyIntroData: {
          basicInfo: {
            公司名称: "Native AI",
            公司阶段: "Seed"
          }
        },
        sections: {
          公司简介: "Native AI 是一家美国创业公司。",
          本轮融资: "时间：2026-06-30；轮次：Seed；金额：$12M；投资方：Example Ventures"
        },
        fieldEvidence: [{
          fieldKey: "fundingAmount",
          fieldLabel: "融资金额",
          valuePreview: "$12M",
          status: "verified",
          sources: [{ sourceId: "source_1", sourceTitle: "Native AI raises seed", sourcePath: "https://example.com/native" }]
        }],
        timeline: [{ date: "2026-06-30", text: "US 公司条目生成" }],
        tags: ["US", "US雷达"]
      },
      sources: [{ id: "source_1", title: "Native AI raises seed", url: "https://example.com/native", sourceType: "funding_news" }],
      versions: [{ id: "version_1", createdAt: "2026-06-30" }]
    }
  });

  assert.equal(genericRendererCalled, true);
  assert.equal(renderedEntry.title, "Native AI");
  assert.equal(renderedEntry.type, "公司");
  assert.equal(renderedEntry.origin, "us_company_radar");
  assert.equal(renderedEntry.channel, "US雷达");
  assert.equal(renderedEntry.sourceType, "US公司雷达");
  assert.equal(renderedEntry.usCompanyRadar.source, "us_company_radar");
  assert.equal(renderedEntry.__usCompanyEntryLike, true);
  assert.ok(renderedEntry.tags.includes("US"));
  assert.ok(renderedEntry.tags.includes("US雷达"));
  assert.match(root.innerHTML, /shared-company-detail/);
  assert.match(root.innerHTML, /data-download-us-company-pdf="us_native_ai"/);
  assert.doesNotMatch(root.innerHTML, /data-download-entry-pdf/);
  assert.match(root.innerHTML, /entry-trace-section/);
  assert.match(root.innerHTML, /引用来源/);
  assert.match(root.innerHTML, /data-us-company-source-urls="us_native_ai"/);
  assert.match(root.innerHTML, /data-us-company-source-submit="us_native_ai"/);
  assert.match(root.innerHTML, /抓取、核验并更新档案/);
  assert.match(root.innerHTML, /US000-1/);
  assert.match(root.innerHTML, /Native AI raises seed/);
  assertTextFragment(root.innerHTML, "https://example.com/native");
  assert.ok(
    root.innerHTML.indexOf("source-table-wrap") < root.innerHTML.indexOf('data-us-company-source-urls="us_native_ai"'),
    "补充 URL 输入区应显示在引用来源列表下方"
  );
  assert.match(root.innerHTML, /Native AI/);
  assert.doesNotMatch(root.innerHTML, /company-evidence-card verified/);
});

test("US company detail loading states use US breadcrumb route", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    selectedCompanyLoading: true,
    selectedCompanyLoadingTitle: "Omen AI"
  });

  assert.match(root.innerHTML, /class="wiki-breadcrumb"/);
  assert.match(root.innerHTML, /<strong>Omen AI<\/strong>/);
  assert.match(root.innerHTML, /正在加载 Omen AI/);
  assert.match(root.innerHTML, /data-us-directory-category=""/);
  assert.doesNotMatch(root.innerHTML, /data-wiki-home/);
  assert.doesNotMatch(root.innerHTML, /知识目录/);
});

test("US company detail breadcrumb preserves category route", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    directoryCategory: "AI 与智能化",
    selectedCompanyDetail: {
      ok: true,
      company: { id: "us_omen_ai", title: "Omen AI" },
      entry: { id: "us_omen_ai", title: "Omen AI", sections: {} },
      sources: []
    },
    renderUsCompanyEntryArticle: (entry) => `
      <article class="wiki-article">
        <nav class="wiki-breadcrumb" aria-label="面包屑"><button type="button">旧</button></nav>
        <h2>${escapeHtml(entry.title)}</h2>
      </article>
    `
  });

  assert.match(root.innerHTML, /data-us-directory-category="">海外<\/button><span>\/<\/span><button type="button" data-us-directory-category="AI 与智能化">AI 与智能化<\/button><span>\/<\/span><strong>Omen AI<\/strong>/);
  assert.doesNotMatch(root.innerHTML, />旧<\/button>/);
});

test("US radar view renders expandable candidate details", () => {
  const root = { innerHTML: "" };
  renderUsCompanyRadarView({
    $: (selector) => selector === "#usCompanyRadarView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    status: {
      config: {},
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        status: "low_confidence",
        oneLinerEn: "Builds AI agents for finance teams.",
        descriptionZh: "Acme AI 为财务团队提供 AI Agent。",
        headquartersText: "San Francisco, CA",
        founders: ["Jane Doe"],
        fundingEvents: [{ date: "2026-06-30", round: "seed", amount: "$12M", investors: "Example Ventures", confidence: "high", sourceUrl: "https://example.com/acme" }],
        sourceCrawlSummary: { usable: 2, blocked: 1, apiRequired: 1, strong: 1, byType: { official_site: 1, api_required: 1 } },
        sourceClassifications: [
          { url: "https://acme.ai/about", title: "About Acme", sourceType: "official_site", sourceStrength: "strong" },
          { url: "https://crunchbase.com/organization/acme", title: "Crunchbase", sourceType: "api_required", sourceStrength: "weak", blocked: true }
        ],
        sourceExcerpts: [{ excerpt: "Acme AI raised $12M to build AI agents for finance teams.", sourceUrl: "https://example.com/acme", sourceTitle: "Acme AI raises seed", sourceType: "funding_news", sourceStrength: "strong", evidenceFields: ["fundingAmount", "investors"] }],
        fieldConfidence: [{ field: "fundingAmount", label: "融资金额", value: "$12M", confidence: "high", evidenceCount: 1, sourceStrength: "strong", sourceUrl: "https://example.com/acme" }],
        ingestJobId: "job_us_company_radar_1",
        automationDecision: { action: "hold_for_review", confidence: 0.72, sourceCount: 1, strongSources: 1, fundingFields: 2, missing: ["website", "strong_source"] },
        matchCandidates: [{ entryId: "entry_1", entryTitle: "Acme AI 中文条目", score: 0.91 }],
        decisions: [null, { action: "hold_for_review", confidence: 0.72, evaluatedAt: "2026-06-30T00:00:00.000Z", missing: ["website"] }]
      }],
      runs: []
    }
  });

  assert.match(root.innerHTML, /us-radar-candidate-details/);
  assert.match(root.innerHTML, /候选详情/);
  assert.match(root.innerHTML, /Builds AI agents for finance teams\./);
  assert.match(root.innerHTML, /San Francisco, CA/);
  assert.match(root.innerHTML, /融资事件/);
  assert.match(root.innerHTML, /seed · \$12M/);
  assert.match(root.innerHTML, /来源策略/);
  assert.match(root.innerHTML, /可用 2 · blocked 1 · API 1 · strong 1/);
  assert.match(root.innerHTML, /api_required · weak · blocked/);
  assert.match(root.innerHTML, /英文来源摘录/);
  assert.match(root.innerHTML, /Acme AI raised \$12M/);
  assert.match(root.innerHTML, /字段置信度/);
  assert.match(root.innerHTML, /融资金额/);
  assert.match(root.innerHTML, /Acme AI 中文条目/);
  assert.match(root.innerHTML, /置信度 0.72 · 来源 1 · 强来源 1 · 融资字段 2/);
  assert.match(root.innerHTML, /缺口：website、strong_source/);
});
