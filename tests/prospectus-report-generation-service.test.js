"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  createProspectusReportGenerationService
} = require("../industry-prospectus/prospectus-report-generation-service.js");

test("prospectus report generation uses one text synthesis without ODR", async () => {
  const modelCalls = [];
  const progress = [];
  let odrCalls = 0;
  const times = ["2026-07-22T00:00:00.000Z", "2026-07-22T00:01:15.000Z"];
  const service = createProspectusReportGenerationService({
    textModelService: {
      isEnabled: () => true,
      generateText: async (request) => {
        modelCalls.push(request);
        return Result.ok({ text: "```markdown\n# 30秒结论\n正文\n```", model: "test-model" });
      }
    },
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => { odrCalls += 1; return {}; }
    },
    now: () => times.shift() || "2026-07-22T00:01:15.000Z"
  });

  const result = await service.generateReport({
    prompt: "已核验证据",
    metadata: { companyName: "硅基流动" }
  }, { reportProgress: (event) => progress.push(event) });

  assert.equal(result.ok, true);
  assert.equal(result.report, "# 30秒结论\n正文");
  assert.equal(result.generation.method, "single_text_model");
  assert.equal(result.generation.elapsedSeconds, 75);
  assert.equal(odrCalls, 0);
  assert.equal(modelCalls[0].maxTokens, 12000);
  assert.equal(modelCalls[0].maxAttempts, 2);
  assert.match(modelCalls[0].messages[0].content, /不得搜索/);
  assert.equal(progress.at(-1).monitor.method, "single_text_model");
  assert.equal(progress.at(-1).monitor.reportChars, result.report.length);
});

test("prospectus report generation falls back to search-free one-round ODR", async () => {
  let odrRequest = null;
  const progress = [];
  const service = createProspectusReportGenerationService({
    textModelService: {
      isEnabled: () => true,
      generateText: async () => Result.fail("model timeout")
    },
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async (request) => {
        odrRequest = request;
        return { report: "# 30秒结论\n降级正文", threadId: "thread_1", sources: [] };
      }
    }
  });

  const result = await service.generateReport({ prompt: "证据包" }, {
    reportProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(result.generation.method, "bounded_odr_fallback");
  assert.equal(result.generation.fallbackUsed, true);
  assert.equal(odrRequest.config.configurable.search_api, "none");
  assert.equal(odrRequest.config.configurable.max_researcher_iterations, 1);
  assert.equal(odrRequest.config.configurable.max_react_tool_calls, 1);
  assert.equal(odrRequest.config.configurable.max_concurrent_research_units, 1);
  assert.equal(progress.some((event) => event.status === "warning" && event.monitor.fallbackUsed), true);
});

test("prospectus report generation analyzes four modules with bounded concurrency", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  const service = createProspectusReportGenerationService({
    textModelService: {
      isEnabled: () => true,
      generateText: async (request) => {
        calls.push(request.auditMeta.moduleKey);
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setImmediate(resolve));
        active -= 1;
        return Result.ok({ text: `${request.auditMeta.moduleKey}：${"深度模块内容".repeat(30)}`, model: "test-model" });
      }
    }
  });
  const modules = ["business", "technology", "financial", "capital"].map((key) => ({
    key,
    label: key,
    prompt: `${key} evidence`,
    minChars: 20,
    pageNumbers: [1, 2, 3]
  }));

  const result = await service.generateAnalysisModules({ modules, metadata: { companyName: "硅基流动" } });

  assert.equal(result.ok, true);
  assert.equal(result.modules.length, 4);
  assert.equal(calls.length, 4);
  assert.equal(maxActive, 2);
  assert.equal(result.generation.method, "sectional_module_analysis");
});

test("prospectus module generation prefers structured section output", async () => {
  let textCalls = 0;
  const service = createProspectusReportGenerationService({
    textModelService: {
      isEnabled: () => true,
      generateText: async () => { textCalls += 1; return Result.fail("should not run"); }
    },
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          sections: [
            { sectionKey: "product_business", markdown: "产品与收入证据。".repeat(20) },
            { sectionKey: "commercial_quality", markdown: "客户与供应商证据。".repeat(20) }
          ],
          evidencePageNumbers: [3, 8]
        },
        model: "structured-test"
      })
    }
  });
  const result = await service.generateAnalysisModules({
    modules: [{
      key: "business",
      label: "商业质量",
      sections: ["产品、业务模式与收入结构", "客户、供应商与商业质量"],
      prompt: "evidence",
      minChars: 100,
      pageNumbers: [3, 8]
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(textCalls, 0);
  assert.equal(result.generation.method, "structured_sectional_module_analysis");
  assert.equal(result.modules[0].sections.length, 2);
  assert.equal(result.modules[0].outputContract, "prospectus_module_sections_v1");
  assert.match(result.modules[0].report, /^# 产品、业务模式与收入结构/u);
});

test("deep synthesis fails closed instead of publishing the ODR fallback", async () => {
  let odrCalls = 0;
  const service = createProspectusReportGenerationService({
    textModelService: {
      isEnabled: () => true,
      generateText: async () => Result.fail("deep synthesis timeout")
    },
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => { odrCalls += 1; return { report: "简版" }; }
    }
  });

  const result = await service.generateReport({ prompt: "四模块研究稿", mode: "deep_synthesis" });

  assert.equal(result.ok, false);
  assert.match(result.error, /timeout/u);
  assert.equal(odrCalls, 0);
});
