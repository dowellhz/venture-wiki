const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadSourcesView() {
  const code = fs.readFileSync(path.join(__dirname, "..", "frontend", "sources-view.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: "sources-view.js" });
  return sandbox.window.WikiSourcesView;
}

test("sources view exposes pure source list html renderer", () => {
  const view = loadSourcesView();
  const html = view.renderSourceListHtml({
    sources: [{
      title: "官网",
      type: "网页",
      channel: "crawler",
      createdAt: "2026-01-01T00:00:00Z",
      summary: "公司介绍",
      parsedText: "AI 整理文本",
      uploader: "worker",
      fileVersion: "v1",
      verified: "已验证",
      path: "/tmp/source"
    }],
    escapeHtml: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    excerpt: (value) => String(value || ""),
    formatAuditTime: (value) => String(value || ""),
    formatDisplayTimestamp: () => "2026-01-01"
  });

  assert.match(html, /<article class="source-card">/);
  assert.match(html, /官网/);
  assert.match(html, /AI 整理文本/);
});
