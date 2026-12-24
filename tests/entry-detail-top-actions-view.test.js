"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../frontend/entry-detail-top-actions-view.js");

test("entry detail places PPT download immediately left of PDF download", () => {
  const view = create({
    escapeHtml: (value) => String(value),
    entryReferenceCode: () => "EW-1",
    isUsCompanyEntry: () => false
  });
  const html = view.renderEntryTopActions({
    id: "entry_1",
    title: "AI 周报",
    type: "速递",
    status: "已发布"
  });

  assert.ok(html.indexOf("data-download-entry-pptx") < html.indexOf("data-download-entry-pdf"));
});
