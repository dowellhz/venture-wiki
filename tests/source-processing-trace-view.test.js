"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const view = require("../frontend/source-processing-trace-view.js");

test("source processing trace renders status, mappings, lineage and retry action", () => {
  const html = view.render([{
    id: "attempt_1",
    url: "https://example.com/article",
    status: "failed",
    error: "读取超时",
    attemptNo: 2,
    fieldMappings: [{ field: "ceo", label: "CEO" }],
    lineage: {
      originalUrl: "https://example.com/article",
      translatedFrom: "https://example.com/article"
    }
  }], {
    escapeHtml: (value) => String(value || ""),
    formatTime: () => "刚刚",
    retryAttributes: () => 'data-retry="attempt_1"'
  });

  assert.match(html, /读取失败/);
  assert.match(html, /采用字段：CEO/);
  assert.match(html, /译文保留原始来源/);
  assert.match(html, /尝试 2 次/);
  assert.match(html, /data-retry="attempt_1"/);
});

test("source processing trace stays hidden when there are no attempts", () => {
  assert.equal(view.render([]), "");
});
