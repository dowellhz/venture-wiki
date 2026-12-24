const test = require("node:test");
const assert = require("node:assert/strict");

const {
  formatIndustryReportSearchReply,
  formatReportTypePrompt,
  normalizeReportSearchText,
  parseReportTemplateSelection,
  searchIndustryReports
} = require("../connectors/feishu/report-search.js");

test("Feishu report search ranks published industry reports", () => {
  const reports = searchIndustryReports({
    entries: [
      { id: "draft", type: "行业", status: "草稿", title: "AI Infra" },
      { id: "a", type: "行业", status: "已发布", title: "AI Infra", summary: "算力与模型服务" },
      { id: "b", type: "行业", status: "已发布", title: "机器人行业", sections: { 观点: "AI infra 需求增长" } }
    ]
  }, "AI Infra");

  assert.deepEqual(reports.map((entry) => entry.id), ["a", "b"]);
});

test("Feishu report search formats replies and template choices", () => {
  assert.equal(normalizeReportSearchText("《AI Infra》"), "ai infra");
  assert.match(formatIndustryReportSearchReply("AI", [{ title: "AI Infra", summary: "长摘要" }]), /R1\. AI Infra/);
  assert.match(formatReportTypePrompt("AI Infra"), /请选择报告类型/);
  assert.ok(parseReportTemplateSelection("1")?.key);
});
