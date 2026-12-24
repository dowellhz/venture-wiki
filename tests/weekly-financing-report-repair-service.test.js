"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const test = require("node:test");
const assert = require("node:assert/strict");

const { Result } = require("../shared/result.js");
const {
  createWeeklyFinancingReportRepairService
} = require("../weekly-financing/weekly-financing-report-repair-service.js");

test("weekly financing report repair removes boilerplate without treating investment opinions as facts", async () => {
  let captured = null;
  const service = createWeeklyFinancingReportRepairService({
    modelTextGenerationService: {
      isEnabled: () => true,
      generateText: async (request) => {
        captured = request;
        return Result.ok({
          text: "```markdown\n# 摘要\n资本从 GPU 保有量转向利用率提升。\n```",
          model: "deepseek"
        });
      }
    }
  });

  const result = await service.repairAiReport({
    digest: { variant: "ai", cnEvents: [], overseasEvents: [] },
    report: "# 摘要\n持续关注，仍需验证。",
    factAudit: {
      issues: [],
      contentIssues: [{
        type: "boilerplate",
        section: "摘要",
        message: "只有关注建议",
        evidence: "持续关注",
        repairInstruction: "改成有因果链的判断"
      }]
    },
    sources: [{ url: "https://example.com/research" }]
  });

  assert.equal(result.ok, true);
  assert.match(result.report, /资本从 GPU 保有量转向利用率提升/);
  assert.match(captured.prompt, /观点无需保证正确/);
  assert.match(captured.prompt, /内容质检识别的废话/);
  assert.match(captured.prompt, /不要用‘证据角色’‘结论边界’/);
  assert.match(captured.prompt, /每个数字引用 \[n\]/);
  assert.match(captured.prompt, /不写搜索、查阅、联系/);
  assert.match(captured.prompt, /反向证据与证伪指标/);
  assertTextFragment(captured.prompt, "https://example.com/research");
  assert.doesNotMatch(result.report, /```/);
});

test("weekly financing report repair uses healthcare headings for healthcare reports", async () => {
  let captured = null;
  const service = createWeeklyFinancingReportRepairService({
    modelTextGenerationService: {
      isEnabled: () => true,
      generateText: async (request) => {
        captured = request;
        return Result.ok({ text: "# 摘要\n医疗融资判断。", model: "deepseek" });
      }
    }
  });

  const result = await service.repairReport({
    digest: { variant: "healthcare", cnEvents: [], overseasEvents: [] },
    report: "# 摘要\n待修复。",
    factAudit: { issues: [], contentIssues: [] },
    sources: []
  });

  assert.equal(result.ok, true);
  assert.equal(captured.operation, "weekly_financing_report_repair");
  assert.match(captured.label, /医疗行业周报/);
  assert.match(captured.prompt, /行业阶段与关键变量/);
  assert.match(captured.prompt, /需求侧与商业化证据/);
  assert.doesNotMatch(captured.prompt, /中国AI融资与公司动态/);
});
