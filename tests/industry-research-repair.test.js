const test = require("node:test");
const assert = require("node:assert/strict");
const { createIndustryResearchService } = require("../report/industry-research-service.js");

test("industry research runs one downgrade repair for an unsupported high-risk fact", async () => {
  let researchCalls = 0;
  let hydrationCalls = 0;
  const unsupportedQuote = "2026 Q1 净利润为 33.84 亿元。";
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ prompt }) => {
        researchCalls += 1;
        if (researchCalls === 2) {
          assert.match(prompt, /高风险事实降级修复/);
          assert.match(prompt, /33\.84 亿元/);
        }
        return {
          threadId: `fact_repair_${researchCalls}`,
          report: researchCalls === 1
            ? buildTechnicalReport().replace("技术定义正文。", unsupportedQuote)
            : buildTechnicalReport(),
          sources: [],
          figures: [],
          execution: {
            observable: true,
            successfulResearchCalls: 1,
            failedToolCalls: [],
            pendingToolCalls: []
          }
        };
      }
    },
    researchSourceService: {
      fetchSeedSources: async () => ({ ok: true, pages: [], attempts: [], failures: [] }),
      hydrateResearchSources: async () => {
        hydrationCalls += 1;
        return {
          ok: true,
          pages: [],
          relevanceError: "",
          factFindings: hydrationCalls === 1
            ? [{
                code: "unsupported_hard_fact",
                severity: "high",
                section: "技术定义",
                quote: unsupportedQuote,
                reason: "没有来源支持该财务数字",
                resolved: false
              }]
            : [],
          attempts: [],
          failures: [],
          reportIntegrity: completeReportIntegrity()
        };
      }
    }
  });

  const result = await service.researchIndustry("Token 效率", { researchTemplate: "technical" });

  assert.equal(researchCalls, 2);
  assert.equal(result.autoPublishEligible, true);
  assert.equal(result.researchPlan.repair.ok, true);
  assert.deepEqual(result.researchPlan.factFindings, []);
  assert.doesNotMatch(result.text, /33\.84 亿元/);
});

test("industry research automatically retries corrupted Unicode without verified sources", async () => {
  let researchCalls = 0;
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ prompt }) => {
        researchCalls += 1;
        if (researchCalls === 2) assert.match(prompt, /Unicode 替换字符/u);
        return {
          threadId: `unicode_repair_${researchCalls}`,
          report: researchCalls === 1
            ? buildTechnicalReport().replace("技术定义正文。", "通过订书肽来实��。")
            : buildTechnicalReport().replace("技术定义正文。", "通过订书肽来实现。"),
          sources: [],
          figures: [],
          execution: {
            observable: true,
            successfulResearchCalls: 1,
            failedToolCalls: [],
            pendingToolCalls: []
          }
        };
      }
    },
    researchSourceService: {
      fetchSeedSources: async () => ({ ok: true, pages: [], attempts: [], failures: [] }),
      hydrateResearchSources: async () => ({
        ok: true,
        pages: [],
        relevanceError: "",
        factFindings: [],
        attempts: [],
        failures: [],
        reportIntegrity: completeReportIntegrity()
      })
    }
  });

  const result = await service.researchIndustry("环肽医药", { researchTemplate: "technical" });

  assert.equal(researchCalls, 2);
  assert.equal(result.autoPublishEligible, true);
  assert.equal(result.researchPlan.repair.ok, true);
  assert.match(result.text, /通过订书肽来实现/u);
  assert.doesNotMatch(result.text, /�/u);
});

test("industry research repairs a deterministic quality-gate failure before auto publishing", async () => {
  let researchCalls = 0;
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ prompt }) => {
        researchCalls += 1;
        if (researchCalls === 2) {
          assert.match(prompt, /必须修复：报告结构质量：报告疑似被截断/);
          assert.match(prompt, /<<<CURRENT_INDUSTRY_REPORT>>>/);
          assert.match(prompt, /后续研究将/);
          assert.match(prompt, /不是从零重新研究，而是对下方现有报告执行一次定点修订/);
        }
        return {
          threadId: `quality_repair_${researchCalls}`,
          report: researchCalls === 1
            ? `${buildTechnicalReport()}\n\n后续研究将`
            : buildTechnicalReport(),
          sources: [],
          figures: []
        };
      }
    }
  });

  const result = await service.researchIndustry("质量门自动修订", { researchTemplate: "technical" });

  assert.equal(researchCalls, 2);
  assert.equal(result.autoPublishEligible, true);
  assert.equal(result.requiresHumanReview, false);
  assert.equal(result.researchPlan.repair.attempted, true);
  assert.equal(result.researchPlan.repair.ok, true);
  assert.equal(result.researchPlan.repair.qualityPassed, true);
  assert.equal(result.researchPlan.repair.remainingQualityReason, "");
  assert.equal(result.researchPlan.quality.ok, true);
});

test("industry research preserves the repaired draft after one unsuccessful quality revision", async () => {
  let researchCalls = 0;
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        researchCalls += 1;
        return {
          threadId: `quality_still_blocked_${researchCalls}`,
          report: researchCalls === 1
            ? `${buildTechnicalReport()}\n\n初稿后续研究将`
            : `${buildTechnicalReport()}\n\n修订稿后续研究将`,
          sources: [],
          figures: []
        };
      }
    }
  });

  const result = await service.researchIndustry("质量门保稿", { researchTemplate: "technical" });

  assert.equal(researchCalls, 2);
  assert.equal(result.autoPublishEligible, false);
  assert.equal(result.requiresHumanReview, true);
  assert.match(result.text, /修订稿后续研究将/);
  assert.ok(result.text.length > 1000);
  assert.ok(result.researchPlan.blockingReasons.some((reason) => /疑似被截断/.test(reason)));
  assert.equal(result.researchPlan.repair.attempted, true);
  assert.equal(result.researchPlan.repair.ok, true);
  assert.equal(result.researchPlan.repair.qualityPassed, false);
  assert.equal(result.researchPlan.repair.remainingQualityReason, "报告疑似被截断");
});

test("industry research preserves the original draft when quality revision fails", async () => {
  let researchCalls = 0;
  const service = createIndustryResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => {
        researchCalls += 1;
        if (researchCalls === 2) throw new Error("修订服务暂时不可用");
        return {
          threadId: "quality_original",
          report: `${buildTechnicalReport()}\n\n原稿后续研究将`,
          sources: [],
          figures: []
        };
      }
    }
  });

  const result = await service.researchIndustry("质量修订失败保稿", { researchTemplate: "technical" });

  assert.equal(researchCalls, 2);
  assert.equal(result.autoPublishEligible, false);
  assert.equal(result.requiresHumanReview, true);
  assert.match(result.text, /原稿后续研究将/);
  assert.equal(result.researchPlan.repair.attempted, true);
  assert.equal(result.researchPlan.repair.ok, false);
  assert.equal(result.researchPlan.repair.error, "修订服务暂时不可用");
  assert.equal(result.researchPlan.repair.qualityPassed, null);
  assert.equal(result.researchPlan.repair.remainingQualityReason, "报告疑似被截断");
});

function buildTechnicalReport() {
  return [
    "# 摘要",
    "基于已抓取的官方仓库资料形成摘要。",
    "# 技术定义",
    "技术定义正文。",
    "# 问题背景",
    "问题背景正文。",
    "# 核心原理",
    "核心原理正文。",
    "# 技术路线",
    "技术路线正文。",
    "# 代表论文与项目",
    "代表项目正文。",
    "# 成熟度评估",
    "成熟度正文。",
    "# 技术瓶颈",
    "技术瓶颈正文。",
    "# 应用场景",
    "应用场景正文。",
    "# 未来演进",
    "未来演进正文。",
    "# 参考来源",
    "https://github.com/tile-ai/TileRT",
    "已抓取来源正文。".repeat(240)
  ].join("\n\n");
}

function completeReportIntegrity() {
  return {
    available: true,
    skipped: false,
    complete: true,
    blocking: false,
    confidence: 0.98,
    findings: []
  };
}
