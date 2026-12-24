const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("financing radar prompts require clean company short names", () => {
  const discoveryService = fs.readFileSync(path.join(__dirname, "..", "radar-company/financing-candidate-discovery-service.js"), "utf8");
  const prompts = fs.readFileSync(path.join(__dirname, "..", "radar-company/financing-discovery-prompts.js"), "utf8");
  const text = `${discoveryService}\n${prompts}`;
  assert.match(text, /先识别融资主体命名实体/);
  assert.match(text, /companyName 只能是真实公司\/产品\/平台短名/);
  assert.match(text, /快手可灵AI首轮融资200亿.*可灵AI/);
  assert.match(text, /不得包含定义句、主营业务、应用场景、融资轮次、金额、估值、投资方或新闻标题后缀/);
  assert.match(text, /不能输出整句/);
  assert.match(text, /只有搜索标题、搜索摘要、URL/);
  assert.match(text, /正文至少同时支持公司主体、融资事件/);
  assert.match(text, /缺少主营业务\/产品定位，不要输出为自动入库候选/);
});
