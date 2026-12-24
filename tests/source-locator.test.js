"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeSourceLocator } = require("../shared/source-locator.js");
const { normalizeSourceRef } = require("../shared/fact-claim-model.js");

test("source locator normalizes page, section and quote without inventing coordinates", () => {
  assert.deepEqual(normalizeSourceLocator({
    pageNumber: "12",
    sectionTitle: "融资历史",
    quote: "公司完成 B 轮融资。"
  }), {
    schemaVersion: 1,
    type: "pdf-page",
    pageNumber: 12,
    sectionTitle: "融资历史",
    quote: "公司完成 B 轮融资。"
  });

  assert.equal(normalizeSourceLocator({ pageNumber: 0, sectionTitle: "", quote: "" }), null);
});

test("source locator preserves supported line ranges and clamps the end", () => {
  assert.deepEqual(normalizeSourceLocator({
    locator: { type: "line-range", lineStart: 8, lineEnd: 4, highlightText: "关键原文" }
  }), {
    schemaVersion: 1,
    type: "line-range",
    quote: "关键原文",
    lineStart: 8,
    lineEnd: 8
  });
});

test("fact claim source refs carry the canonical locator contract", () => {
  const ref = normalizeSourceRef({
    sourceId: "src_1",
    quote: "公司完成 B 轮融资。",
    locator: { type: "pdf-page", pageNumber: 7 }
  });

  assert.deepEqual(ref.locator, {
    schemaVersion: 1,
    type: "pdf-page",
    pageNumber: 7,
    quote: "公司完成 B 轮融资。"
  });
});
