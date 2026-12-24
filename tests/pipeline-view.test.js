const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadPipelineView() {
  const code = fs.readFileSync(path.join(__dirname, "..", "frontend", "pipeline-view.js"), "utf8");
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: "pipeline-view.js" });
  return sandbox.window.WikiPipelineView;
}

test("pipeline view exposes pure list html renderer", () => {
  const view = loadPipelineView();
  const html = view.renderPipelineListHtml({
    pipeline: [{ title: "任务 A", channel: "网页", status: "处理中", createdAt: "2026-01-01T00:00:00Z", stepsDone: 2 }],
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: () => "2026-01-01"
  });

  assert.match(html, /任务 A/);
  assert.match(html, /处理中/);
  assert.equal((html.match(/class="done"/g) || []).length, 2);
});
