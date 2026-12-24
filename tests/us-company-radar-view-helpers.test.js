const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { investmentFieldTaxonomy } = require("../shared/shared-config.js");
const { buildDirectoryMetrics, buildRadarCandidateMetrics, buildUsCompanyCategoryCards, filterBySearch, filterDirectoryCandidates, filterRadarCandidates, filterUsCompaniesByCategory, readUsCompanyCategory, renderUsCompanyDirectoryView } = require("../frontend/us-company/view.js");

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[char]);
}

test("sidebar gives overseas the same navigation footprint as wiki types", () => {
  const index = fs.readFileSync("index.html", "utf-8");
  const styles = fs.readFileSync("styles.css", "utf-8");
  const companyIndex = index.indexOf('data-type="公司"');
  const usNavIndex = index.indexOf('class="nav-item directory-nav-item"');
  const personIndex = index.indexOf('data-type="人物"');
  assert.ok(companyIndex > 0);
  assert.ok(usNavIndex > companyIndex);
  assert.ok(personIndex > usNavIndex);
  assert.match(styles, /\.filter-chip,\s*\.directory-nav-item\s*\{[\s\S]*min-height:\s*44px;/);
  assert.doesNotMatch(styles, /\.nav-us\s*\{/);
});

test("US company category cards use complete company taxonomy and parse level labels", () => {
  const cards = buildUsCompanyCategoryCards([{
    nameEn: "Anthropic",
    categoryText: "AI 与智能化"
  }]);

  assert.equal(cards.length, investmentFieldTaxonomy.length);
  assert.equal(cards[0].name, "AI 与智能化");
  assert.equal(cards[0].count, 1);
  assert.equal(cards.find((item) => item.name === "机器人").count, 0);
  assert.equal(cards.find((item) => item.name === "量子科技").count, 0);
  assert.equal(cards.find((item) => item.name === "海洋与船舶科技").count, 0);
  assert.equal(readUsCompanyCategory({ categoryText: "AI 与智能化" }), "AI 与智能化");
});

test("US company category cards prefer full server facets over the preview page", () => {
  const cards = buildUsCompanyCategoryCards([{
    categoryText: "AI 与智能化",
    nameEn: "Preview AI"
  }], [{
    categoryText: "AI 与智能化",
    count: 174,
    companies: ["Acme AI"]
  }]);

  assert.equal(cards.find((item) => item.name === "AI 与智能化").count, 174);
});

test("US company category cards use only server-provided canonical categories", () => {
  const items = [
    { nameEn: "Perplexity AI", oneLinerZh: "Perplexity 是世界领先的 AI 答案引擎，提供带引用的实时回复。" },
    { nameEn: "Seltz", categoryText: "AI 与智能化" },
    { nameEn: "Patronus AI", categoryText: "AI 与智能化" },
    { nameEn: "Apptronik", categoryText: "机器人" },
    { nameEn: "AppsFlyer", categoryText: "企业服务" },
    { nameEn: "XCures", categoryText: "医疗健康" },
    { nameEn: "Bad Legacy", categoryText: "一级市场" }
  ];
  const cards = buildUsCompanyCategoryCards(items);

  assert.equal(cards.find((item) => item.name === "AI 与智能化").count, 2);
  assert.equal(cards.find((item) => item.name === "机器人").count, 1);
  assert.equal(cards.find((item) => item.name === "企业服务").count, 1);
  assert.equal(cards.find((item) => item.name === "医疗健康").count, 1);
  assert.equal(cards.find((item) => item.name === "其他").count, 2);
  assert.deepEqual(filterUsCompaniesByCategory(items, "机器人").map((item) => item.nameEn), ["Apptronik"]);
  assert.deepEqual(filterUsCompaniesByCategory(items, "AI 与智能化").map((item) => item.nameEn), ["Seltz", "Patronus AI"]);
});

test("US company category cards can use shared company SVG icons", () => {
  const root = { innerHTML: "" };
  renderUsCompanyDirectoryView({
    $: (selector) => selector === "#usCompanyDirectoryView" ? root : null,
    escapeHtml,
    formatAuditTime: (value) => value,
    categoryIcon: (name) => `<svg data-icon="${escapeHtml(name)}"></svg>`,
    directoryLayout: "cards",
    status: {
      directoryItems: [{
        id: "entry:ai",
        nameEn: "AI Co",
        status: "published_new",
        publishedUsCompanyId: "us_ai",
        categoryText: "AI 与智能化"
      }]
    }
  });

  assert.match(root.innerHTML, /<svg data-icon="AI 与智能化"><\/svg>/);
  assert.doesNotMatch(root.innerHTML, /<span class="directory-card-icon">AI<\/span>/);
});

test("US radar candidate metrics and filters group operational states", () => {
  const candidates = [
    { id: "raw", status: "discovered", lastSeenRunId: "run_latest" },
    { id: "enriched", enrichmentStatus: "succeeded" },
    { id: "ready", status: "auto_publish_ready", ingestStatus: "queued" },
    { id: "published", status: "published_new", publishedEntryId: "entry_1", lastSeenRunId: "run_latest" },
    { id: "native-published", status: "published_new", linkedEntryId: "us_1", publishedUsCompanyId: "us_1" },
    { id: "linked", status: "linked_existing", linkedEntryId: "entry_2" },
    { id: "archived", status: "archived_low_confidence" },
    { id: "failed", status: "failed" }
  ];

  assert.deepEqual(buildRadarCandidateMetrics(candidates, { id: "run_latest" }), {
    active: 4,
    latest: 2,
    discovered: 2,
    enriched: 1,
    ready: 0,
    ingesting: 1,
    published: 2,
    linked: 1,
    archived: 1,
    failed: 1
  });
  assert.deepEqual(filterRadarCandidates(candidates, "active").map((item) => item.id), ["raw", "enriched", "ready", "failed"]);
  assert.deepEqual(filterRadarCandidates(candidates, "latest", { id: "run_latest" }).map((item) => item.id), ["raw", "published"]);
  assert.deepEqual(filterRadarCandidates(candidates, "ingesting").map((item) => item.id), ["ready"]);
  assert.deepEqual(filterRadarCandidates(candidates, "published").map((item) => item.id), ["published", "native-published"]);
  assert.deepEqual(filterRadarCandidates(candidates, "linked").map((item) => item.id), ["linked"]);
  assert.deepEqual(filterRadarCandidates(candidates, "archived").map((item) => item.id), ["archived"]);
  assert.deepEqual(filterRadarCandidates(candidates, "unknown").map((item) => item.id), candidates.map((item) => item.id));
});

test("US candidate search helper matches multiple tokens", () => {
  const candidates = [
    { id: "match", nameEn: "Acme AI", investors: "Example Ventures", website: "https://acme.ai" },
    { id: "miss", nameEn: "Beta Bio", investors: "Other Capital" }
  ];

  assert.deepEqual(filterBySearch(candidates, "acme ventures").map((item) => item.id), ["match"]);
  assert.deepEqual(filterBySearch(candidates, "").map((item) => item.id), ["match", "miss"]);
});

test("US company directory metrics count generated states", () => {
  const metrics = buildDirectoryMetrics([
    { status: "published_new", publishedEntryId: "entry_1" },
    { status: "linked_existing", linkedEntryId: "entry_2" },
    { status: "auto_publish_ready", ingestStatus: "queued" },
    { status: "auto_publish_ready", ingestStatus: "running" }
  ]);

  assert.deepEqual(metrics, {
    published: 1,
    linked: 1,
    ready: 2,
    ingesting: 2,
    enriched: 0
  });
});

test("US company directory filter helper supports published and linked states", () => {
  const candidates = [
    { id: "published", status: "published_new", publishedEntryId: "entry_1" },
    { id: "linked", status: "linked_existing", linkedEntryId: "entry_2" }
  ];

  assert.deepEqual(filterDirectoryCandidates(candidates, "published").map((item) => item.id), ["published"]);
  assert.deepEqual(filterDirectoryCandidates(candidates, "linked").map((item) => item.id), ["linked"]);
  assert.deepEqual(filterDirectoryCandidates(candidates, "unknown").map((item) => item.id), ["published", "linked"]);
});
