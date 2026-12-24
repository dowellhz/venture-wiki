const assert = require("node:assert/strict");
const test = require("node:test");
const {
  NO_EVIDENCE_TEXT,
  isMissingInfoText,
  isPlaceholderOnlyText,
  stripMissingInfoText
} = require("../shared/no-evidence-text.js");

test("no evidence text utilities identify placeholders", () => {
  assert.equal(NO_EVIDENCE_TEXT, "当前来源未找到相关可确认信息，需补充材料或人工核验。");
  assert.equal(isMissingInfoText("CEO：当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。"), true);
  assert.equal(isPlaceholderOnlyText("当前来源未找到相关可确认信息，需补充材料或人工核验。"), true);
  assert.equal(isPlaceholderOnlyText("当前来源未找到相关可确认信息，需补充材料或人工核验。创始人张三。"), false);
});

test("no evidence text utilities strip missing prefixes", () => {
  assert.equal(stripMissingInfoText("当前来源未找到相关可确认信息，需补充材料或人工核验。 创始人张三。"), "创始人张三。");
  assert.equal(stripMissingInfoText("CEO：当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。"), "");
  assert.equal(stripMissingInfoText("公司正在扩张。"), "公司正在扩张。");
});
