"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  buildWeeklyDigest
} = require("../weekly-financing/weekly-financing-digest-service.js");
const {
  createWeeklyFinancingResearchService
} = require("../weekly-financing/weekly-financing-research-service.js");
const {
  buildWeeklyFinancingResearchAuditPrompt,
  buildAuditEventWhitelist,
  createWeeklyFinancingResearchAuditService,
  normalizeAuditIssues
} = require("../weekly-financing/weekly-financing-research-audit-service.js");
const {
  aiEvent,
  validAiReport
} = require("./helpers/weekly-financing-ai-fixtures.js");

test("AI research publishes after isolating an audited entity confusion", async () => {
  const trusted = aiEvent("trusted", "CN", "星火智能", "agent");
  const confused = aiEvent("confused", "OVERSEAS", "Mirae", "application");
  const digest = buildWeeklyDigest([trusted, confused], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  const reports = [
    validAiReport().replace("| 星火智能 | 工作流样本 |", "| Mirae、星火智能 | 工作流样本 |"),
    validAiReport()
  ];
  let auditCalls = 0;
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: reports.shift(),
        sources: [{ url: "https://example.com/source" }]
      })
    },
    researchAuditService: {
      auditAiReport: async () => {
        auditCalls += 1;
        if (auditCalls === 1) return Result.ok({
          auditUnavailable: false,
          issues: [{
            severity: "high",
            type: "entity_confusion",
            companyName: "Mirae",
            message: "来源属于同名资产管理公司"
          }],
          blockingIssues: [{
            severity: "high",
            type: "entity_confusion",
            companyName: "Mirae",
            message: "来源属于同名资产管理公司"
          }],
          warnings: []
        });
        return Result.ok({ auditUnavailable: false, issues: [], blockingIssues: [], warnings: [] });
      }
    },
    reportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => Result.ok({
        report: reports.shift(),
        assistantId: "targeted-repair",
        sources: [{ url: "https://example.com/source" }]
      })
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, true);
  assert.equal(result.status, "completed_with_warnings");
  assert.deepEqual(result.isolatedEntities.map((item) => item.companyName), ["Mirae"]);
  assert.doesNotMatch(result.report, /Mirae/);
});

test("AI research audit treats model outages as observable nonblocking warnings", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  const unavailable = await createWeeklyFinancingResearchAuditService()
    .auditAiReport({ digest, report: validAiReport() });
  assert.equal(unavailable.ok, true);
  assert.equal(unavailable.auditUnavailable, true);
  assert.match(unavailable.warnings[0], /未配置/);

  const audited = await createWeeklyFinancingResearchAuditService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        assert.match(request.prompt, /结构化事件白名单/);
        assert.match(request.prompt, /星火智能/);
        assert.match(request.prompt, /允许 ODR 补充白名单外公司/);
        assert.equal(request.maxAttempts, 3);
        assert.equal(request.maxTokens, 7000);
        return Result.ok({
          value: {
            issues: [{
              severity: "critical",
              type: "funding_fact_conflict",
              blockingConfirmed: true,
              blockingBasis: "authoritative_fact_mismatch",
              expectedValue: "融资金额 1 亿元",
              reportedValue: "融资金额 10 亿元",
              companyName: "星火智能",
              message: "融资金额冲突",
              evidence: "报告金额与输入不同",
              repairInstruction: "恢复输入金额"
            }, {
              severity: "low",
              type: "source_gap",
              companyName: "星火智能",
              message: "商业化背景缺来源"
            }]
          }
        });
      }
    }
  }).auditAiReport({ digest, report: validAiReport() });

  assert.equal(audited.ok, true);
  assert.equal(audited.blockingIssues.length, 1);
  assert.deepEqual(audited.warnings, ["商业化背景缺来源"]);
});

test("AI research fails closed when the fact audit is unavailable", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: validAiReport(),
        sources: [{ url: "https://example.com/source" }]
      })
    },
    researchAuditService: {
      auditAiReport: async () => Result.ok({
        auditUnavailable: true,
        issues: [],
        blockingIssues: [],
        contentIssues: [],
        warnings: ["审计暂时不可用"]
      })
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.match(result.error, /事实审计不可用/);
  assert.equal(result.quality.factAudit.available, false);
  assert.match(result.report, /# 本周核心行业判断/);
});

test("AI research audit allows sourced external companies and only blocks current-period financing claims", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  const service = createWeeklyFinancingResearchAuditService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        assertTextFragment(request.prompt, "https://example.com/benchmark");
        return Result.ok({
          value: {
            issues: [{
              severity: "high",
              type: "unknown_funding_company",
              claimScope: "external_research",
              companyName: "Benchmark AI",
              sourceUrl: "https://example.com/benchmark",
              message: "该公司仅作为外部行业案例"
            }, {
              severity: "critical",
              type: "unknown_funding_company",
              claimScope: "weekly_event",
              presentedAsWeeklyEvent: true,
              blockingConfirmed: true,
              blockingBasis: "unlisted_weekly_subject",
              expectedValue: "结构化事件白名单不含 Invented Weekly Co",
              reportedValue: "Invented Weekly Co 本周完成融资",
              companyName: "Invented Weekly Co",
              message: "被错误写成本周融资主体"
            }, {
              severity: "high",
              type: "unknown_funding_company",
              claimScope: "weekly_event",
              presentedAsWeeklyEvent: false,
              companyName: "Horizon3",
              sourceUrl: "https://example.com/horizon3",
              message: "正文已明确标注为外部参考",
              evidence: "该事件不构成本周融资统计"
            }]
          }
        });
      }
    }
  });

  const audited = await service.auditAiReport({
    digest,
    report: `${validAiReport()}\n\nBenchmark AI 是外部行业案例。`,
    sources: [{ url: "https://example.com/benchmark", title: "Benchmark source" }]
  });

  assert.equal(audited.ok, true);
  assert.equal(audited.blockingIssues.length, 1);
  assert.equal(audited.blockingIssues[0].companyName, "Invented Weekly Co");
  assert.deepEqual(audited.warnings, ["该公司仅作为外部行业案例", "正文已明确标注为外部参考"]);
  assert.equal(audited.issues[2].claimScope, "external_research");
  assert.equal(audited.issues[2].severity, "medium");
});

test("AI research preserves external research with source warnings without rerunning ODR", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  let researchCalls = 0;
  const report = `${validAiReport()}\n\nExternal Benchmark 提供行业对比。\n\nhttps://example.com/benchmark`;
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        researchCalls += 1;
        return {
          report,
          sources: [{ url: "https://example.com/benchmark" }]
        };
      }
    },
    researchAuditService: {
      auditAiReport: async ({ sources }) => {
        assert.deepEqual(sources, [{ url: "https://example.com/benchmark" }]);
        const issues = normalizeAuditIssues([{
          severity: "medium",
          type: "source_gap",
          claimScope: "external_research",
          companyName: "External Benchmark",
          message: "一项商业化判断的来源映射不够明确"
        }]);
        return Result.ok({
          auditUnavailable: false,
          issues,
          blockingIssues: [],
          warnings: issues.map((item) => item.message)
        });
      }
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(researchCalls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.status, "completed_with_warnings");
  assert.match(result.report, /External Benchmark/);
  assert.deepEqual(result.isolatedEntities, []);
  assert.match(result.quality.warnings.join(" "), /来源映射不够明确/);
});

test("AI research audit prompt accepts external cases and requires mappable sources", () => {
  const prompt = buildWeeklyFinancingResearchAuditPrompt({
    digest: { cnEvents: [], overseasEvents: [] },
    report: "External AI 是用于比较的行业案例。",
    sources: ["https://example.com/external-ai"]
  });

  assert.match(prompt, /外部公司案例、历史事件、行业数据或第三方观点/);
  assert.match(prompt, /不得因为公司不在白名单而报告 unknown_funding_company/);
  assert.match(prompt, /presentedAsWeeklyEvent/);
  assert.match(prompt, /blockingConfirmed=true/);
  assert.match(prompt, /结构化事件字段为空只表示系统未收录/);
  assert.match(prompt, /只有能明确映射到相关主张时才视为有来源/);
  assertTextFragment(prompt, "https://example.com/external-ai");
});

test("AI research audit downgrades an unconfirmed high-severity candidate to a warning", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  const service = createWeeklyFinancingResearchAuditService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          issues: [{
            severity: "high",
            type: "funding_fact_conflict",
            claimScope: "weekly_event",
            companyName: "星火智能",
            message: "系统投资方字段为空，报告引用了有来源的投资方",
            evidence: "报告列出了投资方"
          }]
        }
      })
    }
  });

  const audited = await service.auditAiReport({ digest, report: validAiReport() });

  assert.equal(audited.ok, true);
  assert.deepEqual(audited.blockingIssues, []);
  assert.equal(audited.issues[0].severity, "high");
  assert.equal(audited.issues[0].blockingDecision, "warning");
  assert.match(audited.issues[0].blockingReason, /观察期策略/);
  assert.deepEqual(audited.warnings, ["系统投资方字段为空，报告引用了有来源的投资方"]);
});

test("AI research audit merges duplicate company facts before checking conflicts", () => {
  const whitelist = buildAuditEventWhitelist({
    overseasEvents: [{
      companyName: "Mirendil",
      financingDate: "2026-07-30",
      financingRound: "种子轮",
      financingAmount: "2亿美元",
      investors: []
    }, {
      companyName: "Mirendil",
      financingDate: "2026-07-30",
      financingRound: "Seed",
      financingAmount: "$200 million",
      investors: ["Andreessen Horowitz", "Kleiner Perkins", "Nvidia"],
      sourceUrls: ["https://example.com/mirendil"]
    }]
  });

  assert.equal(whitelist.length, 1);
  assert.deepEqual(whitelist[0].financingRounds, ["种子轮", "Seed"]);
  assert.deepEqual(whitelist[0].investors, ["Andreessen Horowitz", "Kleiner Perkins", "Nvidia"]);
  assert.deepEqual(whitelist[0].sourceUrls, ["https://example.com/mirendil"]);
});

test("AI research content quality issues trigger targeted editing but never become fact blockers", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  let auditCalls = 0;
  let repairCalls = 0;
  const improvedReport = validAiReport().replace(
    "若出现可验证的客户续费数据，将增强工作流壁垒判断。",
    "多笔融资共同指向可量化工作流：若客户只购买试点而不扩席，该判断将被推翻。"
  );
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: validAiReport(),
        sources: [{ url: "https://example.com/source" }]
      })
    },
    researchAuditService: {
      auditAiReport: async () => {
        auditCalls += 1;
        return Result.ok({
          auditUnavailable: false,
          issues: [],
          blockingIssues: [],
          contentIssues: auditCalls === 1 ? [{
            type: "boilerplate",
            section: "下周观察指标",
            message: "只有跟踪建议，没有投资判断",
            evidence: "若出现可验证的客户续费数据",
            repairInstruction: "改成具体判断与推翻条件"
          }] : [],
          warnings: []
        });
      }
    },
    reportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => {
        repairCalls += 1;
        return Result.ok({ report: improvedReport, sources: [{ url: "https://example.com/source" }] });
      }
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, true);
  assert.equal(repairCalls, 1);
  assert.equal(result.quality.factAudit.blockingIssues.length, 0);
  assert.match(result.report, /该判断将被推翻/);
});

test("AI research continues targeted repair while content issues remain", async () => {
  const digest = buildWeeklyDigest([aiEvent("cn_ai", "CN", "星火智能", "agent")], {
    from: "2026-07-20",
    to: "2026-07-26",
    variant: "ai"
  });
  let auditCalls = 0;
  let repairCalls = 0;
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: validAiReport(),
        sources: [{ url: "https://example.com/source" }]
      })
    },
    researchAuditService: {
      auditAiReport: async () => {
        auditCalls += 1;
        return Result.ok({
          auditUnavailable: false,
          issues: [],
          blockingIssues: [],
          contentIssues: auditCalls <= 2 ? [{
            type: "repetition",
            section: "摘要",
            message: "摘要与正文重复",
            evidence: "重复内容",
            repairInstruction: "压缩摘要"
          }] : [],
          warnings: []
        });
      }
    },
    reportRepairService: {
      isEnabled: () => true,
      repairAiReport: async () => {
        repairCalls += 1;
        return Result.ok({
          report: validAiReport().replace("若出现可验证的客户续费数据，将增强工作流壁垒判断。", `第 ${repairCalls} 轮具体投资判断。`),
          sources: [{ url: "https://example.com/source" }]
        });
      }
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, true);
  assert.equal(repairCalls, 2);
  assert.equal(auditCalls, 3);
  assert.match(result.report, /第 2 轮具体投资判断/);
});
