"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const { inspectProspectusAnalysisQuality } = require("../industry-prospectus/prospectus-analysis-quality-service.js");
const { inspectIndustryReportQuality } = require("../report/industry-research-report-utils.js");
const { createProspectusAnalysisService } = require("../industry-prospectus/prospectus-analysis-service.js");
const {
  createProspectusExternalResearchService
} = require("../industry-prospectus/prospectus-external-research-service.js");
const {
  applyProspectusReportEdits,
  enforceBlockingFindingRemovals,
  removeProspectusMetadataPreamble,
  removeProspectusPendingReferenceSections
} = require("../industry-prospectus/prospectus-report-remediation-service.js");
const { repairProspectusReferences } = require("../industry-prospectus/prospectus-analysis-report-builder.js");
const {
  buildResearchCheckpoint,
  createProspectusResearchCheckpointService
} = require("../industry-prospectus/prospectus-research-checkpoint-service.js");
const { buildParsedProspectus, buildValidProspectusReport, buildValidResearchDossier } = require("./helpers/industry-prospectus-fixtures.js");

test("prospectus quality gate requires a sharp auditable conclusion", () => {
  const valid = inspectProspectusAnalysisQuality(buildValidProspectusReport());
  assert.equal(valid.ok, true);
  assert.equal(valid.stance, "谨慎");
  assert.equal(valid.pageReferenceCount, 12);

  const vague = buildValidProspectusReport().replace("基本面判断：谨慎", "基本面判断：机遇与风险并存");
  assert.match(inspectProspectusAnalysisQuality(vague).reason, /明确基本面判断/);
  const publishQuality = inspectIndustryReportQuality(vague, "prospectus_analysis", {
    profile: "prospectus_publish",
    prospectusQualityPolicy: { inspect: inspectProspectusAnalysisQuality }
  });
  assert.equal(publishQuality.ok, false);
  assert.equal(publishQuality.findings[0].code, "prospectus_quality_failed");

  const markdownLabels = buildValidProspectusReport()
    .replace("基本面判断：谨慎", "**基本面判断**：谨慎")
    .replace("核心矛盾：", "**核心矛盾**：")
    .replace("判断置信度：中", "**判断置信度**：较高");
  assert.equal(inspectProspectusAnalysisQuality(markdownLabels).ok, true);

  const decoratedLabels = buildValidProspectusReport()
    .replace("基本面判断：谨慎", "**『基本面判断：』** 谨慎")
    .replace("核心矛盾：", "**『核心矛盾：』** ")
    .replace("判断置信度：中", "**『判断置信度：』** 中偏高");
  assert.equal(inspectProspectusAnalysisQuality(decoratedLabels).ok, true);

  const compactPageLabels = buildValidProspectusReport().replaceAll(/Page (\d+)/g, "Page$1");
  assert.equal(inspectProspectusAnalysisQuality(compactPageLabels).ok, true);

  const compactValuationHeading = buildValidProspectusReport().replace("## Bear/Base/Bull 估值情景", "## Bear/Base/Bull估值情景");
  assert.equal(inspectProspectusAnalysisQuality(compactValuationHeading).ok, true);

  const leakedRepairTrace = buildValidProspectusReport().replace("基本面判断：谨慎", "基本面判断：谨慎\n\nfc_001修正：原始报告错误归因客户收入");
  assert.match(inspectProspectusAnalysisQuality(leakedRepairTrace).reason, /内部事实修复痕迹/);
});

test("prospectus analysis plans bounded external checks before legacy fallback writing", async () => {
  const calls = [];
  const searches = [];
  const progressEvents = [];
  const openDeepResearchClient = {
    isEnabled: () => true,
    runResearch: async ({ prompt }) => {
      calls.push(prompt);
      return { report: buildValidProspectusReport(), sources: [] };
    }
  };
  const externalResearchService = createProspectusExternalResearchService({
    structuredJsonModelService: {
      generateJson: async () => ({ ok: true, value: { queries: [{ section: "诉讼与合规", query: "处罚 诉讼", rationale: "核验未决风险" }] }, model: "test-model" })
    },
    searchService: {
      search: async (payload) => {
        searches.push(payload);
        return { results: [{ title: "基流科技监管资料", url: "https://example.com/regulator", publishedAt: "2026-07-20", snippet: "未发现处罚", confidence: 0.9 }] };
      }
    }
  });
  const service = createProspectusAnalysisService({
    openDeepResearchClient,
    externalResearchService,
    researchDossierService: { buildDossier: async () => ({ ok: true, dossier: buildValidResearchDossier() }) }
  });

  const result = await service.analyzeProspectus(
    { metadata: buildParsedProspectus().metadata, parsedProspectus: buildParsedProspectus() },
    { reportProgress: (event) => progressEvents.push(event) }
  );

  assert.equal(result.ok, true);
  assert.equal(searches.length, 14);
  assert.match(searches[0].query, /基流科技/);
  assert.equal(searches[0].strictSubjectMatch, true);
  assert.equal(searches.some((item) => /论文 DOI/u.test(item.query)), true);
  assert.equal(searches.some((item) => /benchmark 测评/u.test(item.query)), true);
  assert.match(calls[0], /反向证据/);
  assert.equal(result.externalSources[0].sections.includes("诉讼与合规"), true);
  assert.equal(progressEvents.some((event) => event.monitor?.activity === "research_plan" && event.monitor.queryCount === 14), true);
  assert.equal(progressEvents.some((event) => event.monitor?.activity === "external_search" && event.monitor.acceptedSourceCount === 1), true);
  assert.equal(progressEvents.some((event) => event.monitor?.activity === "evidence_dossier"), true);
});

test("prospectus analysis delegates final writing to the injected synthesis service", async () => {
  let generationRequest = null;
  let odrCalls = 0;
  const service = createProspectusAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => { odrCalls += 1; return {}; }
    },
    reportGenerationService: {
      isEnabled: () => true,
      generateReport: async (request) => {
        generationRequest = request;
        return Result.ok({
          report: buildValidProspectusReport(),
          sources: [],
          generation: { method: "single_text_model", elapsedSeconds: 42 }
        });
      }
    },
    researchDossierService: {
      buildDossier: async () => Result.ok({ dossier: buildValidResearchDossier() })
    }
  });

  const parsedProspectus = buildParsedProspectus();
  const result = await service.analyzeProspectus({
    metadata: parsedProspectus.metadata,
    parsedProspectus
  });

  assert.equal(result.ok, true);
  assert.equal(result.generation.method, "single_text_model");
  assert.equal(odrCalls, 0);
  assert.match(generationRequest.prompt, /招股书页码证据/);
});

test("prospectus analysis resumes from an evidence checkpoint without repeating search or dossier generation", async () => {
  const parsedProspectus = buildParsedProspectus();
  const dossier = buildValidResearchDossier();
  let researchCalls = 0;
  let dossierCalls = 0;
  const checkpoint = buildResearchCheckpoint({
    metadata: parsedProspectus.metadata,
    researchPlan: { queries: [{ id: "q1", query: "基流科技 公司历程" }] },
    externalSources: [{ citationId: "W1", title: "公司历程", url: "https://example.com/history" }],
    researchDossier: dossier,
    now: () => "2026-07-24T10:00:00.000Z"
  });
  const service = createProspectusAnalysisService({
    reportGenerationService: {
      isEnabled: () => true,
      generateAnalysisModules: async ({ modules }) => Result.ok({
        modules: modules.map((module) => ({ ...module, report: `${module.label}深度研究稿` }))
      }),
      generateReport: async () => Result.ok({
        report: buildValidProspectusReport(),
        generation: { method: "sectional_deep_synthesis" }
      })
    },
    externalResearchService: {
      researchProspectus: async () => {
        researchCalls += 1;
        return { researchPlan: {}, externalSources: [] };
      }
    },
    researchDossierService: {
      buildDossier: async () => {
        dossierCalls += 1;
        return Result.ok({ dossier });
      }
    },
    researchCheckpointService: createProspectusResearchCheckpointService()
  });

  const result = await service.analyzeProspectus({
    metadata: parsedProspectus.metadata,
    parsedProspectus,
    researchCheckpoint: checkpoint
  });

  assert.equal(result.ok, true);
  assert.equal(researchCalls, 0);
  assert.equal(dossierCalls, 0);
  assert.equal(result.externalSources[0].citationId, "W1");
  assert.equal(result.generation.researchCheckpointUsed, true);
});

test("prospectus analysis uses topic modules before deep synthesis when supported", async () => {
  let moduleRequest = null;
  let synthesisRequest = null;
  const service = createProspectusAnalysisService({
    reportGenerationService: {
      isEnabled: () => true,
      generateAnalysisModules: async (request) => {
        moduleRequest = request;
        return Result.ok({ modules: request.modules.map((module) => ({ ...module, report: `${module.label}深度研究稿` })) });
      },
      generateReport: async (request) => {
        synthesisRequest = request;
        return Result.ok({ report: buildValidProspectusReport(), generation: { method: "sectional_deep_synthesis" } });
      }
    },
    researchDossierService: {
      buildDossier: async () => Result.ok({ dossier: buildValidResearchDossier() })
    }
  });

  const parsedProspectus = buildParsedProspectus();
  const result = await service.analyzeProspectus({ metadata: parsedProspectus.metadata, parsedProspectus });

  assert.equal(result.ok, true);
  assert.equal(moduleRequest.modules.length, 4);
  assert.equal(moduleRequest.modules.every((module) => module.pageNumbers.length > 0), true);
  assert.equal(synthesisRequest.mode, "deep_synthesis");
  assert.match(synthesisRequest.prompt, /目标长度 15000-25000/u);
  assert.equal(result.generation.depthProfile, "deep");
  assert.equal(result.generation.moduleCount, 4);
  assert.equal(result.generation.expectedMinimumEvidencePages, 12);
});

test("prospectus external research uses the submitted simplified company name as search subject", async () => {
  const searches = [];
  const service = createProspectusExternalResearchService({
    searchService: {
      search: async (payload) => {
        searches.push(payload);
        return { results: [] };
      }
    }
  });

  await service.executeResearchPlan({
    queries: [{ id: "q1", section: "技术测评", query: "硅基流动 独立性能测评" }]
  }, {
    submittedCompanyName: "硅基流动",
    companyName: "硅基流动",
    companySearchName: "硅基流動科技"
  });

  assert.equal(searches.length, 1);
  assert.equal(searches[0].subject, "硅基流动");
  assert.equal(searches[0].strictSubjectMatch, true);
});

test("prospectus external research relaxes issuer matching only for industry coverage", async () => {
  const searches = [];
  const service = createProspectusExternalResearchService({
    searchService: {
      search: async (payload) => {
        searches.push(payload);
        return { results: [] };
      }
    }
  });

  await service.executeResearchPlan({
    queries: [{
      id: "industry_1",
      coverageKey: "industry_market",
      sourceScope: "industry",
      section: "所在行业研究",
      query: "爱德泰科技 光通信市场规模"
    }]
  }, {
    companyName: "深圳市愛德泰科技股份有限公司",
    companySearchName: "愛德泰科技"
  });

  assert.equal(searches[0].subject, "爱德泰科技");
  assert.equal(searches[0].strictSubjectMatch, false);
});

test("prospectus repair uses a bounded structured model instead of rerunning ODR research", async () => {
  const events = [];
  let odrCalls = 0;
  const structuredCalls = [];
  const service = createProspectusAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => { odrCalls += 1; return { report: buildValidProspectusReport() }; }
    },
    structuredJsonModelService: {
      generateJson: async (request) => {
        structuredCalls.push(request);
        return { ok: true, value: { edits: [{ code: "fc_001", match: "客户B为股东", replacement: "客户B身份未核验" }] }, model: "test-model" };
      }
    }
  });

  const result = await service.repairProspectusAnalysis({
    metadata: { companyName: "基流科技" },
    draftReport: `${buildValidProspectusReport()}\n客户B为股东`,
    quality: { reason: "事实冲突", factAudit: { blockingFindings: [{ code: "fc_001", reportClaim: "客户B为股东", requiredCorrection: "删除错误映射" }] } },
    researchDossier: {
      anonymousEntityMappings: [{ anonymousLabel: "客户B", status: "not_verified" }]
    }
  }, {
    reportProgress: (event) => events.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(odrCalls, 0);
  assert.equal(structuredCalls.length, 1);
  assert.equal(structuredCalls[0].operation, "prospectus_report_repair");
  assert.match(structuredCalls[0].messages[0].content, /唯一字段 edits/);
  assert.match(structuredCalls[0].messages[1].content, /客户B 均未通过实名核验/);
  assert.match(structuredCalls[0].messages[1].content, /必须逐项执行全部 blockingFindings/);
  assert.equal(events[0].monitor.method, "structured_json_model");
  assert.equal(events.at(-1).status, "success");
  assert.equal(events.at(-1).monitor.blockingFindingCount, 1);
});

test("prospectus structured edits apply only audited exact matches and report unresolved codes", () => {
  const result = applyProspectusReportEdits("收入占比16.1%（Page 24）。", [
    { code: "page_1", match: "16.1%（Page 24）", replacement: "16.1%（根据Page 231数据计算）" },
    { code: "unknown", match: "收入", replacement: "营收" },
    { code: "page_2", match: "不存在的原文", replacement: "替换" }
  ], [{ code: "page_1" }, { code: "page_2" }]);

  assert.equal(result.report, "收入占比16.1%（根据Page 231数据计算）。");
  assert.deepEqual(result.appliedCodes, ["page_1"]);
  assert.deepEqual(result.unresolvedCodes, ["page_2"]);
});

test("prospectus repair enforcement removes exact audited identity claims after model repair", () => {
  const result = enforceBlockingFindingRemovals([
    "2. **核心客户同时为外部股东**：客户B为一家香港上市公司。",
    "**系统判断：** 三名执行董事均为\"90后\"，创始团队产业经历有限。独立董事关系无法确认。",
    "- 三名执行董事均为90后，平均年龄约33岁，产业管理经验有限",
    "- 客户B身份未独立确认"
  ].join("\n"), [
    {
      code: "anon_001",
      category: "anonymous_entity_mapping",
      reportClaim: "核心客户同时为外部股东：客户B为一家香港上市公司",
      requiredCorrection: "删除同时为外部股东的表述"
    },
    {
      code: "bio_001",
      category: "named_person_biography",
      reportClaim: "三名执行董事均为\"90后\"",
      requiredCorrection: "删除此断言"
    }
  ]);

  assert.equal(result.unresolvedCodes.length, 0);
  assert.deepEqual(result.enforcedCodes, ["anon_001", "bio_001"]);
  assert.doesNotMatch(result.report, /核心客户同时为外部股东|三名执行董事均为.?90后/u);
  assert.match(result.report, /独立董事关系无法确认/u);
  assert.match(result.report, /客户B身份未独立确认/u);
});

test("prospectus reference repair removes generated pending-reference copies of report claims", () => {
  const report = [
    "# 30秒结论",
    "核心判断来自招股书事实，Page 24。",
    "# 参考来源",
    "1. 公开报道：https://example.com/report",
    "# 待核验参考",
    "1. **核心客户同时为外部股东**：客户B（招股书事实，Page 178）。",
    "2. **执行董事王旭阳女士**：联席董事长（招股书事实，Page 112）。"
  ].join("\n");

  const repaired = repairProspectusReferences(report, {}, [{ title: "公开报道", url: "https://example.com/report" }]);

  assert.doesNotMatch(repaired, /# 待核验参考|核心客户同时为外部股东|联席董事长/u);
  assert.match(repaired, /# 参考来源/u);
  assertTextFragment(repaired, "https://example.com/report");
});

test("prospectus pending-reference removal preserves later peer headings", () => {
  const report = [
    "# 参考来源",
    "https://example.com/report",
    "## 待核验参考",
    "错误复制的招股书正文。",
    "# 附录",
    "应保留。"
  ].join("\n");

  assert.equal(removeProspectusPendingReferenceSections(report), [
    "# 参考来源",
    "https://example.com/report",
    "# 附录",
    "应保留。"
  ].join("\n"));
});

test("prospectus metadata preamble removal is idempotent across retries", () => {
  const report = [
    "> 类型：招股书解读",
    "> 公司：基流科技",
    "",
    "> 类型：招股书解读",
    "> 市场：香港联交所",
    "",
    "# 30秒结论",
    "正文"
  ].join("\n");

  assert.equal(removeProspectusMetadataPreamble(report), "# 30秒结论\n正文");
});

test("prospectus repair fails closed when structured generation is unavailable", async () => {
  const service = createProspectusAnalysisService({
    openDeepResearchClient: { isEnabled: () => true }
  });

  const result = await service.repairProspectusAnalysis({ quality: { reason: "事实冲突" } });

  assert.equal(result.ok, false);
  assert.match(result.error, /结构化修复服务不可用/);
});

test("prospectus analysis continues with warnings when external claim coverage is low", async () => {
  let odrCalls = 0;
  const invalidDossier = {
    ...buildValidResearchDossier(),
    evidence: [],
    coverage: { claimCoverageRatio: 0, tierABSourceCount: 0, independentBenchmarkCount: 0 },
    generation: { status: "complete", method: "structured_json_model", inputSourceCount: 8 }
  };
  const service = createProspectusAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => { odrCalls += 1; return { report: buildValidProspectusReport() }; }
    },
    externalResearchService: { researchProspectus: async () => ({ researchPlan: {}, externalSources: Array.from({ length: 8 }, (_, index) => ({ url: `https://example.com/${index}` })) }) },
    researchDossierService: { buildDossier: async () => ({ ok: true, dossier: invalidDossier }) }
  });

  const result = await service.analyzeProspectus({ metadata: buildParsedProspectus().metadata, parsedProspectus: buildParsedProspectus() });

  assert.equal(result.ok, true);
  assert.equal(result.researchDossier.coverage.claimCoverageRatio, 0);
  assert.equal(odrCalls, 1);
});

test("prospectus analysis degrades a failed dossier build and still generates the report", async () => {
  let odrCalls = 0;
  const service = createProspectusAnalysisService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => { odrCalls += 1; return { report: buildValidProspectusReport() }; }
    },
    externalResearchService: { researchProspectus: async () => ({ researchPlan: {}, externalSources: [] }) },
    researchDossierService: { buildDossier: async () => ({ ok: false, error: "model timeout" }) }
  });

  const result = await service.analyzeProspectus({ metadata: buildParsedProspectus().metadata, parsedProspectus: buildParsedProspectus() });

  assert.equal(result.ok, true);
  assert.equal(result.researchDossier.generation.status, "degraded");
  assert.equal(odrCalls, 1);
});
