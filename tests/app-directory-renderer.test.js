const test = require("node:test");
const assert = require("node:assert/strict");

const directoryRendererApi = require("../frontend/app-directory-renderer.js");

function createRenderer() {
  return directoryRendererApi.create({
    escapeHtml: (value) => String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  });
}

test("app directory renderer maps directory and category icons", () => {
  const renderer = createRenderer();

  assert.match(renderer.navIcon("公司"), /class="nav-icon"/);
  assert.match(renderer.navIcon("公司"), /M4 21V7/);
  assert.match(renderer.categoryIcon("医疗健康"), /M8 3h8v6h5v8h-5v4H8v-4H3V9h5/);
  assert.match(renderer.categoryIcon("量子科技"), /<ellipse cx="12" cy="12"/);
  assert.match(renderer.categoryIcon("未知分类"), /<rect x="4" y="4"/);
});

test("app directory renderer renders escaped breadcrumb actions", () => {
  const renderer = createRenderer();
  const html = renderer.renderBreadcrumb([
    { label: "知识目录", action: "home" },
    { label: "<公司>", type: "公司", restoreCompanyRoute: true },
    { label: "AI & 医疗", companyLevel1: "AI & 医疗" },
    { label: "当前" }
  ]);

  assert.match(html, /data-wiki-home/);
  assert.match(html, /data-company-breadcrumb/);
  assert.match(html, /data-company-level1="AI &amp; 医疗"/);
  assert.match(html, /<strong>当前<\/strong>/);
  assert.doesNotMatch(html, /<公司>/);
});
