"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { Result } = require("../shared/result.js");
const {
  repairAiReport,
  repairWeeklyReport
} = require("../weekly-financing/weekly-financing-research-repair-pipeline.js");
const { aiEvent, validAiReport } = require("./helpers/weekly-financing-ai-fixtures.js");

test("weekly financing repair pipeline continues until content issues are cleared", async () => {
  let repairCalls = 0;
  let auditCalls = 0;
  const result = await repairAiReport({
    aiReportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => {
        repairCalls += 1;
        return Result.ok({ report: `${validAiReport()}\n\n第 ${repairCalls} 轮修复。` });
      }
    },
    aiResearchAuditService: {
      auditAiReport: async () => {
        auditCalls += 1;
        return Result.ok({
          auditUnavailable: false,
          issues: [],
          blockingIssues: [],
          contentIssues: auditCalls === 1 ? [{
            type: "repetition",
            section: "摘要",
            message: "仍有重复内容",
            evidence: "重复内容",
            repairInstruction: "继续压缩"
          }] : [],
          warnings: []
        });
      }
    },
    digest: {
      variant: "ai",
      cnEvents: [aiEvent("event_1", "CN", "星火智能", "agent")],
      overseasEvents: []
    },
    report: validAiReport(),
    sources: [{ url: "https://example.com/source" }],
    quality: { ok: true },
    factAudit: {
      auditUnavailable: false,
      issues: [],
      blockingIssues: [],
      contentIssues: [{
        type: "repetition",
        section: "摘要",
        message: "存在重复内容",
        evidence: "重复内容",
        repairInstruction: "压缩"
      }],
      warnings: []
    },
    isolatedEntities: []
  });

  assert.equal(repairCalls, 2);
  assert.equal(auditCalls, 2);
  assert.match(result.report, /第 2 轮修复/);
  assert.deepEqual(result.factAudit.contentIssues, []);
});

test("weekly financing repair pipeline repairs healthcare structure without changing variants", async () => {
  const report = [
    "# 摘要",
    "医疗融资出现结构变化。",
    "# 中国医疗融资公司",
    "# 海外医疗融资公司",
    "# 医疗细分赛道分析",
    "# 国内与海外医疗投资对比",
    "# 重点公司观察",
    "# 风险与待核验信息",
    "# 参考来源",
    "- [1] [Healthcare Source](https://example.com/health)"
  ].join("\n");
  let repairCalls = 0;
  const result = await repairWeeklyReport({
    reportRepairService: {
      isEnabled: () => true,
      repairReport: async () => {
        repairCalls += 1;
        return Result.ok({ report, sources: [{ url: "https://example.com/health" }] });
      }
    },
    aiResearchAuditService: {
      auditReport: async () => Result.ok({
        auditUnavailable: false,
        issues: [],
        blockingIssues: [],
        contentIssues: [],
        warnings: []
      })
    },
    digest: { variant: "healthcare", region: "all", cnEvents: [], overseasEvents: [] },
    report: "# 摘要\n缺少医疗章节。",
    sources: [],
    quality: { ok: false, reason: "缺少章节" },
    factAudit: { auditUnavailable: false, issues: [], blockingIssues: [], contentIssues: [] },
    isolatedEntities: []
  });

  assert.equal(repairCalls, 1);
  assert.equal(result.quality.ok, true);
  assert.match(result.report, /# 中国医疗融资公司/);
  assert.doesNotMatch(result.report, /# 中国AI融资与公司动态/);
});

test("weekly financing repair pipeline attempts low-score insight enhancement only once", async () => {
  let repairCalls = 0;
  const lowInsightQuality = {
    available: true,
    overall: 2.5,
    warnings: ["推理链偏弱"],
    needsEnhancement: true
  };
  const result = await repairAiReport({
    aiReportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => {
        repairCalls += 1;
        return Result.ok({ report: `${validAiReport()}\n\n补充证伪条件。` });
      }
    },
    aiResearchAuditService: {
      auditAiReport: async () => Result.ok({
        auditUnavailable: false,
        issues: [],
        blockingIssues: [],
        contentIssues: [],
        insightQuality: lowInsightQuality,
        warnings: ["Insight：推理链偏弱"]
      })
    },
    digest: {
      variant: "ai",
      cnEvents: [aiEvent("event_1", "CN", "星火智能", "agent")],
      overseasEvents: []
    },
    report: validAiReport(),
    sources: [],
    quality: { ok: true },
    factAudit: {
      auditUnavailable: false,
      issues: [],
      blockingIssues: [],
      contentIssues: [],
      insightQuality: lowInsightQuality,
      warnings: ["Insight：推理链偏弱"]
    },
    isolatedEntities: []
  });

  assert.equal(repairCalls, 1);
  assert.equal(result.quality.ok, true);
  assert.equal(result.factAudit.insightQuality.needsEnhancement, true);
  assert.match(result.report, /补充证伪条件/);
});

test("weekly financing repair pipeline rejects a long repair that removes required headings", async () => {
  const originalReport = validAiReport();
  const result = await repairAiReport({
    aiReportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => Result.ok({
        report: `# 本周投资简报\n${"过度压缩。".repeat(120)}`
      })
    },
    aiResearchAuditService: {
      auditAiReport: async () => {
        throw new Error("结构不完整的候选不应进入事实复审");
      }
    },
    digest: {
      variant: "ai",
      cnEvents: [aiEvent("event_1", "CN", "星火智能", "agent")],
      overseasEvents: []
    },
    report: originalReport,
    sources: [{ url: "https://example.com/source" }],
    quality: { ok: true },
    factAudit: {
      auditUnavailable: false,
      issues: [],
      blockingIssues: [],
      contentIssues: [{
        type: "repetition",
        message: "存在重复",
        evidence: "重复内容"
      }],
      warnings: []
    },
    isolatedEntities: []
  });

  assert.equal(result.report, originalReport);
  assert.equal(result.quality.ok, true);
  assert.match(result.repairError, /严重不完整/);
});

test("weekly financing repair pipeline retains the previous report when content quality regresses", async () => {
  const originalReport = validAiReport();
  const result = await repairAiReport({
    aiReportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => Result.ok({
        report: `${originalReport}\n\n新增一段没有投资信息增量的内容。`
      })
    },
    aiResearchAuditService: {
      auditAiReport: async () => Result.ok({
        auditUnavailable: false,
        issues: [],
        blockingIssues: [],
        contentIssues: [{
          type: "repetition",
          message: "原有重复仍然存在",
          evidence: "重复内容"
        }, {
          type: "boilerplate",
          message: "新增模板化内容",
          evidence: "新增一段"
        }],
        warnings: []
      })
    },
    digest: {
      variant: "ai",
      cnEvents: [aiEvent("event_1", "CN", "星火智能", "agent")],
      overseasEvents: []
    },
    report: originalReport,
    sources: [{ url: "https://example.com/source" }],
    quality: { ok: true },
    factAudit: {
      auditUnavailable: false,
      issues: [],
      blockingIssues: [],
      contentIssues: [{
        type: "repetition",
        message: "原有重复",
        evidence: "重复内容"
      }],
      warnings: []
    },
    isolatedEntities: []
  });

  assert.equal(result.report, originalReport);
  assert.equal(result.factAudit.contentIssues.length, 1);
  assert.match(result.repairError, /未改善质量/);
});

test("repair uses isolated events and sources and continues when an audited repair still names the isolated entity", async () => {
  let calls = 0;
  const executionContext = { jobId: "weekly-model-job", checkpointData: {}, checkpoint: async () => ({ ok: true }) };
  const safe = aiEvent("safe", "CN", "星火智能", "agent");
  const bad = { ...aiEvent("bad", "OVERSEAS", "Confused Corp", "agent"), sourceUrls: ["https://bad.example/source"] };
  const isolatedEntities = [{ identity: "confused", companyName: "Confused Corp", sourceUrls: bad.sourceUrls }];
  const result = await repairAiReport({
    digest: { variant: "ai", cnEvents: [safe], overseasEvents: [bad], from: "2026-07-20", to: "2026-07-26" },
    report: `${validAiReport()}\nConfused Corp`, sources: [{ url: bad.sourceUrls[0] }, { url: safe.sourceUrls[0] }],
    quality: { ok: true }, factAudit: { blockingIssues: [], contentIssues: [] }, isolatedEntities,
    executionContext,
    reportRepairService: { isEnabled: () => true, repairReport: async (input, context) => {
      assert.equal(context.jobId, executionContext.jobId);
      calls += 1;
      assert.equal(input.digest.overseasEvents.length, 0);
      assert.equal(input.digest.cnEvents.length, 1);
      assert.deepEqual(input.sources, [{ url: safe.sourceUrls[0] }]);
      return Result.ok({ report: validAiReport() + (calls === 1 ? "\nConfused Corp" : "") });
    } },
    aiResearchAuditService: { auditReport: async (input, context) => {
      assert.equal(context.jobId, executionContext.jobId);
      assert.equal(input.digest.overseasEvents.length, 0);
      assert.deepEqual(input.sources, [{ url: safe.sourceUrls[0] }]);
      return { auditUnavailable: false, blockingIssues: [], issues: [], contentIssues: [] };
    } }
  });
  assert.equal(calls, 2);
  assert.doesNotMatch(result.report, /Confused Corp/);
});
