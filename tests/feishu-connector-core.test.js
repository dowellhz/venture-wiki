const assert = require("node:assert/strict");
const test = require("node:test");
const {
  extractCompanyName,
  isConnectionTestText,

} = require("../connectors/feishu-connector.js");

test("extractCompanyName supports explicit Feishu commands", () => {
  assert.equal(extractCompanyName("公司：星辰天合\n请入库这篇文章"), "星辰天合");
  assert.equal(extractCompanyName("#公司 川土微\nhttps://example.com/a"), "川土微");
  assert.equal(extractCompanyName("入库 基流科技\n资料正文"), "基流科技");
});

test("isConnectionTestText requires exact test phrase", () => {
  assert.equal(isConnectionTestText("调通测试"), true);
  assert.equal(isConnectionTestText(" 公司：星辰天合\n调通测试"), false);
});
