"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  buildFinancingReportFactAuditPrompt,
  createFinancingReportFactAuditService
} = require("../financing-analysis/financing-report-fact-audit-service.js");
const {
  buildMonthlyFinancingResearchDecision
} = require("../financing-trends/monthly-financing-research-audit-service.js");

test("shared financing audit applies the same confirmed-conflict policy to monthly reports", async () => {
  const digest = {
    id: "healthcare_monthly_1",
    variant: "healthcare",
    allEvents: [{
      companyName: "CareLoop",
      financingRound: "A轮",
      financingAmount: "1亿元",
      investors: []
    }, {
      companyName: "CareLoop",
      financingRound: "Series A",
      financingAmount: "$14M",
      investors: ["Health Ventures"],
      sourceUrls: ["https://example.com/careloop"]
    }]
  };
  const service = createFinancingReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async ({ prompt, operation, usageType }) => {
        assert.match(prompt, /审计月报融资研究/);
        assert.match(prompt, /变体：healthcare/);
        assert.match(prompt, /Health Ventures/);
        assert.equal(operation, "financing_monthly_research_audit");
        assert.equal(usageType, "融资月报");
        return Result.ok({
          value: {
            issues: [{
              severity: "high",
              type: "funding_fact_conflict",
              claimScope: "weekly_event",
              companyName: "CareLoop",
              message: "系统投资方为空但报告补充了投资方"
            }, {
              severity: "critical",
              type: "funding_fact_conflict",
              claimScope: "weekly_event",
              blockingConfirmed: true,
              blockingBasis: "authoritative_fact_mismatch",
              expectedValue: "A轮 1亿元",
              reportedValue: "B轮 10亿元",
              companyName: "CareLoop",
              message: "融资轮次和金额明确冲突"
            }]
          }
        });
      }
    }
  });

  const audited = await service.auditReport({
    digest,
    reportKind: "monthly",
    variant: "healthcare",
    report: "# 摘要\nCareLoop完成融资。\n# 参考来源\nhttps://example.com/careloop"
  });

  assert.equal(audited.ok, true);
  assert.equal(audited.issues[0].severity, "high");
  assert.equal(audited.issues[0].blockingDecision, "warning");
  assert.equal(audited.blockingIssues.length, 1);
  assert.equal(audited.blockingIssues[0].message, "融资轮次和金额明确冲突");
});

test("shared financing audit keeps high issues as warnings during gate observation", async () => {
  const service = createFinancingReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({ value: { issues: [{
        severity: "high",
        type: "funding_fact_conflict",
        claimScope: "weekly_event",
        blockingConfirmed: true,
        blockingBasis: "authoritative_fact_mismatch",
        expectedValue: "A轮 1亿元",
        reportedValue: "B轮 10亿元",
        companyName: "CareLoop",
        message: "观察期高风险提示"
      }] } })
    }
  });

  const audited = await service.auditReport({ digest: {}, report: "# 摘要\n正文" });

  assert.equal(audited.blockingIssues.length, 0);
  assert.equal(audited.issues[0].severity, "high");
  assert.equal(audited.issues[0].blockingDecision, "warning");
  assert.deepEqual(audited.warnings, ["观察期高风险提示"]);
});

test("shared financing audit always releases investment insight as a warning", async () => {
  const service = createFinancingReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({ value: { issues: [{
        severity: "critical",
        type: "unsupported_claim",
        claimScope: "analysis",
        blockingConfirmed: true,
        blockingBasis: "authoritative_fact_mismatch",
        expectedValue: "尚无直接证据",
        reportedValue: "资本将向垂直工作流集中",
        message: "投资判断证据仍然有限"
      }] } })
    }
  });

  const audited = await service.auditReport({ digest: {}, report: "# 摘要\n投资 insight。" });

  assert.equal(audited.blockingIssues.length, 0);
  assert.equal(audited.issues[0].blockingDecision, "warning");
  assert.match(audited.issues[0].blockingReason, /insight/);
  assert.deepEqual(audited.warnings, ["投资判断证据仍然有限"]);
});

test("shared financing audit scores weak insight as a non-blocking enhancement warning", async () => {
  const service = createFinancingReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({ value: {
        issues: [],
        contentIssues: [],
        insightQuality: {
          insightCount: 1,
          novelty: 2,
          reasoningCompleteness: 2.5,
          investmentRelevance: 4,
          crossEventSynthesis: 2,
          falsifiability: 1.5,
          overall: 2.4,
          warnings: ["证伪条件不足"]
        }
      } })
    }
  });

  const audited = await service.auditReport({
    digest: { allEvents: [{ companyName: "A" }, { companyName: "B" }, { companyName: "C" }, { companyName: "D" }] },
    report: "# 摘要\n分析判断。"
  });

  assert.equal(audited.blockingIssues.length, 0);
  assert.equal(audited.insightQuality.available, true);
  assert.equal(audited.insightQuality.needsEnhancement, true);
  assert.equal(audited.insightQuality.overall, 2.4);
  assert.match(audited.warnings.join(" "), /Insight/);
});

test("shared financing audit recognizes explicit external background and self-contradicting source gaps", async () => {
  const service = createFinancingReportFactAuditService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({ value: { issues: [{
        severity: "critical",
        type: "unknown_funding_company",
        claimScope: "weekly_event",
        presentedAsWeeklyEvent: true,
        blockingConfirmed: true,
        blockingBasis: "unlisted_weekly_subject",
        expectedValue: "不在白名单",
        reportedValue: "CuspAI 融资（外部背景）",
        companyName: "CuspAI",
        message: "白名单外公司"
      }, {
        severity: "medium",
        type: "source_gap",
        claimScope: "external_research",
        companyName: "科莱索医疗",
        message: "没有 URL",
        evidence: "来源：https://example.com/company"
      }] } })
    }
  });

  const audited = await service.auditReport({ digest: {}, report: "# 摘要\n正文" });

  assert.equal(audited.blockingIssues.length, 0);
  assert.equal(audited.issues.length, 1);
  assert.equal(audited.issues[0].claimScope, "external_research");
  assert.equal(audited.issues[0].presentedAsWeeklyEvent, false);
});

test("monthly financing decision retains warnings without blocking publication", () => {
  const decision = buildMonthlyFinancingResearchDecision({
    quality: { ok: true, missingHeadings: [], hasUrl: true },
    factAudit: {
      auditUnavailable: false,
      issues: [{ severity: "medium", message: "外部案例来源映射较弱" }],
      blockingIssues: [],
      contentIssues: [],
      warnings: ["外部案例来源映射较弱"]
    }
  });

  assert.equal(decision.ok, true);
  assert.equal(decision.status, "completed_with_warnings");
  assert.equal(decision.quality.factAudit.available, true);
  assert.deepEqual(decision.quality.factAudit.blockingIssues, []);
});

test("monthly financing decision only fails closed for unavailable audit or confirmed blockers", () => {
  const missing = buildMonthlyFinancingResearchDecision({ quality: { ok: true } });
  const unavailable = buildMonthlyFinancingResearchDecision({
    quality: { ok: true },
    factAudit: { auditUnavailable: true, blockingIssues: [], warnings: ["模型超时"] }
  });
  const blocked = buildMonthlyFinancingResearchDecision({
    quality: { ok: true },
    factAudit: {
      auditUnavailable: false,
      blockingIssues: [{ severity: "high", blockingDecision: "blocked" }]
    }
  });

  assert.equal(missing.ok, false);
  assert.match(missing.error, /事实审计不可用/);
  assert.equal(unavailable.ok, false);
  assert.match(unavailable.error, /审计不可用/);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /已确认/);
});

test("monthly audit prompt treats system empty fields as missing data rather than conflicts", () => {
  const prompt = buildFinancingReportFactAuditPrompt({
    reportKind: "monthly",
    variant: "ai",
    digest: { allEvents: [{ companyName: "Infra AI", investors: [] }] },
    report: "Infra AI 的投资方由公开来源补充。",
    sources: [{ url: "https://example.com/infra" }]
  });

  assert.match(prompt, /结构化事件字段为空只表示系统未收录/);
  assert.match(prompt, /high 及以下只作为观察期 warning/);
  assert.match(prompt, /本月融资主体/);
});
