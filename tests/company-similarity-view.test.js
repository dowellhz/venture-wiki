const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/company-similarity-view.js");
const { create: createViewModel } = require("../frontend/company-similarity-view-model.js");

test("company similarity view model prefers calibrated match percentage", () => {
  const viewModel = createViewModel();
  const [item] = viewModel.normalizeItems({
    items: [{
      company: { id: "company_2", title: "Runway" },
      rawScorePercent: 61,
      scorePercent: 75,
      matchPercent: 75,
      matchLevel: "strong"
    }]
  });

  assert.equal(item.matchPercent, 75);
  assert.equal(Object.hasOwn(item, "matchLevel"), false);
  assert.equal(Object.hasOwn(item, "reasons"), false);
  assert.equal(Object.hasOwn(item, "scorePercent"), false);
});

test("company similarity view renders only compact company names", () => {
  const view = create({ escapeHtml: (value) => String(value) });
  const html = view.render({ id: "company_1", type: "公司" }, {
    status: "ready",
    items: [{
      id: "company_2",
      title: "Runway",
      matchPercent: 85,
      matchLevel: "high",
      reasons: ["共同领域：AI 与智能化 / AIGC", "产品/技术重合：视频生成"]
    }]
  });

  assert.match(html, /相似公司/);
  assert.match(html, /data-entry="company_2"/);
  assert.match(html, /related-content-icon-company/);
  assert.match(html, /<strong>Runway<\/strong>/);
  assert.doesNotMatch(html, /85%|高度相似|共同领域|产品\/技术重合/);
});

test("company similarity view distinguishes insufficient data from no matches", () => {
  const view = create({ escapeHtml: (value) => String(value) });
  const html = view.render({ id: "company_1", type: "公司" }, {
    status: "ready",
    recommendationStatus: "insufficient_data",
    missingFields: ["行业分类", "商业模式"],
    items: []
  });

  assert.match(html, /暂无法计算/);
  assert.match(html, /行业分类、商业模式/);
  assert.doesNotMatch(html, /暂无达到推荐阈值/);
});

test("company similarity view omits the entire section when no match reaches the threshold", () => {
  const view = create({ escapeHtml: (value) => String(value) });

  assert.equal(view.render({ id: "company_1", type: "公司" }, {
    status: "ready",
    recommendationStatus: "no_match",
    items: []
  }), "");
});

test("company similarity view model keeps sixty percent and removes lower matches", () => {
  const viewModel = createViewModel();
  const items = viewModel.normalizeItems({
    items: [{
      id: "company_2",
      company: { id: "company_2", title: "六十分公司" },
      matchPercent: 60
    }, {
      company: { id: "company_3", title: "五十五分公司" },
      matchPercent: 55
    }]
  });

  assert.deepEqual(items.map((item) => item.title), ["六十分公司"]);
});

test("company similarity view opens overseas recommendations in the overseas directory", () => {
  const viewModel = createViewModel();
  const view = create({ escapeHtml: (value) => String(value) });
  const items = viewModel.normalizeItems({
    refType: "us_company",
    items: [{ company: { id: "us_2", title: "Distyl AI" }, matchPercent: 80 }]
  });
  const html = view.render({ id: "us_1", type: "公司" }, { status: "ready", items });

  assert.match(html, /data-us-company="us_2"/);
  assert.match(html, /data-us-company-title="Distyl AI"/);
  assert.doesNotMatch(html, /data-entry="us_2"/);
});

test("company similarity view never renders user decision controls", () => {
  const view = create({
    escapeHtml: (value) => String(value),
    isCurrentUserAdmin: () => true
  });
  const html = view.render({ id: "company_1", type: "公司" }, {
    status: "ready",
    items: [{
      id: "company_2",
      title: "同行公司",
      refType: "wiki_entry",
      matchPercent: 85,
      feedbackDecision: "same_lane"
    }]
  });

  assert.match(html, /data-entry="company_2"/);
  assert.doesNotMatch(html, /data-similarity-decision/);
  assert.doesNotMatch(html, /aria-pressed/);
});
