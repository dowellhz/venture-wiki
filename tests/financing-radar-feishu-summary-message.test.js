const test = require("node:test");
const assert = require("node:assert/strict");

const {
  buildFeishuSummaryMessage,
  compactText
} = require("../radar-company/feishu-summary-message.js");

test("financing radar Feishu summary omits missing-info placeholder values", () => {
  const message = buildFeishuSummaryMessage({
    companyName: "测试公司",
    summary: "面向工业场景的 AI 平台。",
    round: "A轮",
    amount: "当前来源未找到相关可确认信息，需补充材料或人工核验。",
    investors: "测试资本",
    sourceUrl: "https://example.com/news"
  }, {});

  assert.match(message, /融资雷达摘要：测试公司/);
  assert.match(message, /轮次：A轮/);
  assert.match(message, /投资方：测试资本/);
  assert.doesNotMatch(message, /需补充材料/);
});

test("compactText strips field-specific missing-info text", () => {
  assert.equal(compactText("CEO：当前来源未找到与「CEO」相关的可确认信息，需补充材料或人工核验。"), "");
});
