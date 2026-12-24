"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { Result } = require("../shared/result.js");
const { buildWeeklyDigest } = require("../weekly-financing/weekly-financing-digest-service.js");
const {
  createWeeklyFinancingResearchService
} = require("../weekly-financing/weekly-financing-research-service.js");
const {
  isolateWeeklyFinancingDigest
} = require("../weekly-financing/weekly-financing-entity-isolation-service.js");

test("AI research retains the last researched draft instead of publishing a deterministic fallback", async () => {
  const events = [
    event("safe", "SafeCo"),
    event("confused", "Mirendil"),
    event("conflict", "Qventus"),
    event("late-conflict", "Tiiny AI")
  ];
  const digest = buildWeeklyDigest(events, {
    from: "2026-07-27",
    to: "2026-08-02",
    variant: "ai"
  });
  const reports = [
    validReport("Mirendil、Qventus 与 Tiiny AI"),
    validReport("已清除 Mirendil，保留 Qventus 与 Tiiny AI")
  ];
  const auditedEventNames = [];
  let auditCall = 0;
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: reports.shift(),
        sources: events.flatMap((item) => item.sourceUrls.map((url) => ({ url })))
      })
    },
    researchAuditService: {
      auditAiReport: async ({ digest: auditDigest }) => {
        auditCall += 1;
        auditedEventNames.push([
          ...(auditDigest.cnEvents || []),
          ...(auditDigest.overseasEvents || [])
        ].map((item) => item.companyName));
        if (auditCall === 1) return auditResult([blocking("entity_confusion", "Mirendil")]);
        if (auditCall === 2) return auditResult([blocking("funding_fact_conflict", "Qventus")]);
        if (auditCall === 3) return auditResult([blocking("unknown_funding_company", "Tiiny AI")]);
        return auditResult([]);
      }
    },
    reportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => reports.length
        ? Result.ok({ report: reports.shift(), sources: events.flatMap((item) => item.sourceUrls.map((url) => ({ url }))) })
        : Result.fail("定点改写服务中断")
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });
  const isolated = isolateWeeklyFinancingDigest(digest, events, result.isolatedEntities);

  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.notEqual(result.assistantId, "deterministic_isolation_fallback");
  assert.match(result.quality.repairError, /定点改写服务中断/);
  assert.deepEqual(result.isolatedEntities.map((item) => item.companyName), ["Mirendil", "Qventus"]);
  assert.match(result.report, /Mirendil|Qventus|Tiiny AI/);
  assert.match(result.quality.reason, /critical\/high/);
  assert.deepEqual(auditedEventNames, [
    ["SafeCo", "Mirendil", "Qventus", "Tiiny AI"],
    ["SafeCo", "Qventus", "Tiiny AI"]
  ]);
  assert.deepEqual(isolated.events.map((item) => item.companyName), ["SafeCo", "Tiiny AI"]);
  assert.deepEqual(result.sources.map((item) => item.url), ["https://example.com/safe", "https://example.com/late-conflict"]);
});

test("AI research preserves investment analysis through a progressive isolation rewrite", async () => {
  const events = [
    event("safe", "SafeCo"),
    event("confused", "Mirendil"),
    event("conflict", "Qventus")
  ];
  const digest = buildWeeklyDigest(events, {
    from: "2026-07-27",
    to: "2026-08-02",
    variant: "ai"
  });
  const reports = [
    validReport("Mirendil、Qventus 与 SafeCo"),
    validReport("Qventus 与 SafeCo"),
    validReport("SafeCo 的投资判断、主要风险与下一步验证均已保留")
  ];
  const assistants = ["initial", "first-repair", "safe-repair"];
  const auditedEventNames = [];
  let auditCall = 0;
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: reports.shift(),
        assistantId: assistants.shift(),
        sources: events.flatMap((item) => item.sourceUrls.map((url) => ({ url })))
      })
    },
    researchAuditService: {
      auditAiReport: async ({ digest: auditDigest }) => {
        auditCall += 1;
        auditedEventNames.push([
          ...(auditDigest.cnEvents || []),
          ...(auditDigest.overseasEvents || [])
        ].map((item) => item.companyName));
        if (auditCall === 1) return auditResult([blocking("entity_confusion", "Mirendil")]);
        if (auditCall === 2) return auditResult([blocking("funding_fact_conflict", "Qventus")]);
        return auditResult([]);
      }
    },
    reportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => Result.ok({
        report: reports.shift(),
        assistantId: assistants.shift(),
        sources: events.flatMap((item) => item.sourceUrls.map((url) => ({ url })))
      })
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, true);
  assert.equal(result.status, "completed_with_warnings");
  assert.equal(result.assistantId, "safe-repair");
  assert.equal(result.quality.isolationFallback, undefined);
  assert.deepEqual(result.isolatedEntities.map((item) => item.companyName), ["Mirendil", "Qventus"]);
  assert.doesNotMatch(result.report, /Mirendil|Qventus/);
  assert.match(result.report, /投资判断、主要风险与下一步验证/);
  assert.deepEqual(auditedEventNames, [
    ["SafeCo", "Mirendil", "Qventus"],
    ["SafeCo", "Qventus"],
    ["SafeCo"]
  ]);
});

function event(id, companyName) {
  return {
    id,
    companyName,
    region: "OVERSEAS",
    financingDate: "2026-07-30",
    financingRound: "Seed",
    financingAmount: "$10M",
    investors: ["Example Capital"],
    business: `${companyName} builds AI software for enterprises.`,
    sourceUrls: [`https://example.com/${id}`],
    topicClassification: { layer: "application" }
  };
}

function blocking(type, companyName) {
  return {
    severity: "high",
    type,
    companyName,
    message: `${companyName} 存在高风险问题`
  };
}

function auditResult(blockingIssues) {
  return Result.ok({
    auditUnavailable: false,
    issues: blockingIssues,
    blockingIssues,
    warnings: []
  });
}

function validReport(companyText) {
  const headings = [
    "本周投资简报",
    "市场温度计",
    "投资判断跟踪器",
    "主题深挖",
    "公司雷达",
    "国内外资本与商业化对照",
    "下周观察指标",
    "数据偏差与待核验",
    "事件与来源附录"
  ];
  return headings.map((heading) => `# ${heading}\n\n${companyText}。本节保留完整的结构化说明和可核验信息。`).join("\n\n")
    + "\n\nhttps://example.com/source";
}
