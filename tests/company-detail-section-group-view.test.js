"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildSectionBlocks, renderGroupHeading } = require("../frontend/company-detail-section-group-view.js");

test("company detail section group view shares ordering and safe heading markup", () => {
  const entries = [
    ["技术与产品壁垒", "壁垒"],
    ["近期动态", "动态"],
    ["竞争格局与差异化", "竞争"]
  ];
  const blocks = buildSectionBlocks("公司", entries);

  assert.deepEqual(blocks.map((block) => block.kind === "group" ? block.title : block.entry[0]), [
    "近期动态",
    "投资分析",
    "竞争格局与差异化",
    "技术与产品壁垒"
  ]);
  assert.match(renderGroupHeading(blocks[1], {
    escapeHtml: (value) => String(value || "").replace(/</g, "&lt;"),
    className: "draft-section-group"
  }), /class="company-detail-section-group draft-section-group"/);
  assert.deepEqual(buildSectionBlocks("人物", entries), entries.map((entry) => ({ kind: "section", entry })));
});
