const assert = require("node:assert/strict");
const test = require("node:test");

global.window = global;
require("../frontend/review-view.js");

test("review view renders drafts without sourceIds", () => {
  const nodes = new Map([
    ["#updateLog", { innerHTML: "" }],
    ["#draftCount", { textContent: "" }],
    ["#draftList", { innerHTML: "" }],
    ["#draftDetail", { innerHTML: "" }]
  ]);

  const selected = global.WikiReviewView.renderDraftsView({
    $: (selector) => nodes.get(selector) || null,
    templates: { 公司: {} },
    drafts: [{
      id: "draft_1",
      title: "测试公司",
      type: "公司",
      summary: "测试公司是一家企业服务公司。",
      sections: {
        技术与产品壁垒: "壁垒",
        近期动态: "动态",
        竞争格局与差异化: "竞争"
      }
    }],
    selectedDraftId: "draft_1",
    syncCompanyIntroSection: (_type, sections) => sections || {},
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;"),
    formatRichText: (value) => String(value || ""),
    formatEditorText: (value) => String(value || ""),
    excerpt: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || "")
  });

  assert.equal(selected, "draft_1");
  const html = nodes.get("#draftDetail").innerHTML;
  assert.match(html, /来源 0/);
  assert.equal((html.match(/>投资分析</g) || []).length, 1);
  assert.ok(html.indexOf("近期动态") < html.indexOf("投资分析"));
  assert.ok(html.indexOf("竞争格局与差异化") < html.indexOf("技术与产品壁垒"));
});

test("review view explains a stale target instead of displaying another draft", () => {
  const nodes = new Map([
    ["#updateLog", { innerHTML: "" }],
    ["#draftCount", { textContent: "" }],
    ["#draftList", { innerHTML: "" }],
    ["#draftDetail", { innerHTML: "" }]
  ]);

  const selected = global.WikiReviewView.renderDraftsView({
    $: (selector) => nodes.get(selector) || null,
    reviewModel: {
      kind: "missing",
      selectedDraftId: "draft_missing",
      visibleDrafts: [{ id: "draft_other", title: "另一条草稿", type: "公司" }],
      draftCount: 1
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: () => ""
  });

  assert.equal(selected, "draft_missing");
  assert.match(nodes.get("#draftDetail").innerHTML, /不会改为展示其他草稿/);
  assert.doesNotMatch(nodes.get("#draftDetail").innerHTML, /另一条草稿/);
});

test("review view renders a focused person decision instead of the full draft editor", () => {
  const nodes = new Map([
    ["#updateLog", { innerHTML: "" }],
    ["#draftCount", { textContent: "" }],
    ["#draftList", { innerHTML: "" }],
    ["#draftDetail", { innerHTML: "" }]
  ]);

  const selected = global.WikiReviewView.renderDraftsView({
    $: (selector) => nodes.get(selector) || null,
    reviewModel: {
      kind: "person_duplicate_review",
      selectedDraftId: "person_left::person_right",
      visibleDrafts: [],
      draftCount: 1,
      review: {
        id: "person_left::person_right",
        left: { title: "张刘", role: "CEO", companies: ["公司 A"] },
        right: { title: "张刘", role: "科学家", companies: ["公司 B"] }
      }
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: () => ""
  });

  assert.equal(selected, "person_left::person_right");
  assert.match(nodes.get("#draftDetail").innerHTML, /只需处理 1 项/);
  assert.doesNotMatch(nodes.get("#draftDetail").innerHTML, /draftTitleInput|draftCompanyIntroInput|发布更新/);
});
