const assert = require("node:assert/strict");
const test = require("node:test");
const {
  findCompanyNameEvidence,
  normalizeEvidenceName,
  textContainsCompanyName
} = require("../shared-company/evidence/company-name-evidence-matcher.js");

test("company name evidence matcher finds short Chinese and Latin identity names", () => {
  assert.equal(textContainsCompanyName("蓝海智能宣布完成融资。", [normalizeEvidenceName("蓝海智能")]), true);
  assert.equal(textContainsCompanyName("OpenAI builds AI systems.", [normalizeEvidenceName("OpenAI")]), true);
});

test("company name evidence matcher rejects generic one-character and short Latin names", () => {
  const evidence = findCompanyNameEvidence({
    label: "公司名称",
    value: "AI",
    evidenceNames: ["AI", "云"]
  }, [{
    sourceId: "src_1",
    sourceTitle: "AI 行业报道",
    sourceTrust: "media_database",
    text: "AI 行业继续增长。"
  }]);

  assert.deepEqual(evidence, []);
});

test("company name evidence matcher returns source metadata and matched quote", () => {
  const evidence = findCompanyNameEvidence({
    label: "公司名称",
    value: "北京蓝海智能科技有限公司",
    evidenceNames: ["北京蓝海智能科技有限公司", "蓝海智能"]
  }, [{
    sourceId: "src_1",
    sourceTitle: "融资报道",
    sourcePath: "https://example.com/news",
    sourceTrust: "media_database",
    url: "https://example.com/news",
    text: "蓝海智能宣布完成新一轮融资。\n其他内容。"
  }]);

  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].sourceId, "src_1");
  assert.equal(evidence[0].url, "https://example.com/news");
  assert.equal(evidence[0].quote, "蓝海智能宣布完成新一轮融资。");
});
