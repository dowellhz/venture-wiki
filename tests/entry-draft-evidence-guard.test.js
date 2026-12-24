"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { draftHasNoEvidence } = require("../entry/entry-draft-evidence-guard.js");

const stateWith = (...sources) => ({ sources });

test("draft evidence guard rejects drafts without linked or usable sources", () => {
  assert.equal(draftHasNoEvidence({}, { sources: [] }), true);
  assert.equal(draftHasNoEvidence({ sourceIds: ["missing"] }, stateWith({ id: "other" })), true);
  assert.equal(draftHasNoEvidence({ sourceIds: ["s"] }, stateWith({ id: "s", parsedText: "short", summary: "暂无可用信息" })), true);
  assert.equal(draftHasNoEvidence({ sourceIds: ["s"] }, stateWith({ id: "s", parsedText: "未解析到正文".repeat(10) })), true);
  assert.equal(draftHasNoEvidence({ sourceIds: ["s"] }, stateWith({ id: "s", parsedText: "未获得可用内容".repeat(10) })), true);
});

test("draft evidence guard accepts parsed text, useful summary or raw public pages", () => {
  assert.equal(draftHasNoEvidence({ sourceIds: ["text"] }, stateWith({ id: "text", parsedText: "这是足够长且可用于入库的公司正文材料".repeat(3) })), false);
  assert.equal(draftHasNoEvidence({ sourceIds: ["summary"] }, stateWith({ id: "summary", summary: "这是足够长且可用于入库的公司摘要材料".repeat(3) })), false);
  assert.equal(draftHasNoEvidence({ sourceIds: ["page"] }, stateWith({ id: "page", publicPages: [{ rawText: "这是足够长且可用于入库的网页正文材料".repeat(3) }] })), false);
});

test("draft evidence guard respects verification and custom minimum lengths", () => {
  assert.equal(draftHasNoEvidence({ sourceIds: ["s"] }, stateWith({
    id: "s", requireSourceVerification: true, parsedText: "short", publicPages: [{}]
  }), 5), false);
  assert.equal(draftHasNoEvidence({ sourceIds: ["s"] }, stateWith({
    id: "s", requireSourceVerification: true, summary: "正文解析服务接入后将补充完整内容"
  }), 5), true);
  assert.equal(draftHasNoEvidence({ sourceIds: ["bad", "good"] }, stateWith(
    { id: "bad", summary: "暂无可用信息" },
    { id: "good", parsedText: "这是足够长且可用的正文内容" }
  ), 10), false);
});
