"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createCompanyProfileProgressiveAnalysisService
} = require("../company/ai/company-profile-progressive-analysis-service.js");

test("targeted validation clear overrides invalid legacy financial content", async () => {
  const auditEvents = [];
  const service = createCompanyProfileProgressiveAnalysisService({
    getRuntimeEnvValue: () => "0"
  });
  const result = await service.analyzeCompanyFieldsProgressively({
    material: {
      title: "Mirendil",
      companyName: "Mirendil",
      text: "Mirendil completed a seed financing round."
    },
    context: {
      restrictAnalysisToTargetFields: true,
      analysisTargetSections: ["财务与经营数据"]
    },
    fallback: {
      title: "Mirendil",
      summary: "AI 科研平台",
      sections: {
        核心业务: "面向科研人员提供 AI 工具。",
        财务与经营数据: "Mirendil 完成 2 亿美元种子轮融资。"
      },
      formattedSections: {
        财务与经营数据: {
          kind: "financialData",
          tables: [{ headers: ["指标", "数值"], rows: [["融资额", "2 亿美元"]] }]
        }
      },
      companyIntro: "现有公司简介",
      companyIntroData: { basicInfo: { 公司名称: "Mirendil" } },
      generationState: { status: "incomplete", timeoutFailures: 2, open: true }
    },
    config: { model: "test-model" },
    apiKey: "test-key",
    modelInput: "source text",
    sourcePriorityText: "official",
    buildSystemPrompt: () => "system",
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    normalizeResult: (value) => value,
    languageService: {},
    isAbortError: () => false,
    callCompanyBasicInfoModel: async () => ({}),
    callCompanyFieldModel: async () => ({}),
    callCompanyFieldGroupModel: async () => ({}),
    generateCompanyFieldsByGroup: async () => {},
    generateCompanyFieldsOneByOne: async ({ fields, onFieldResult }) => {
      await onFieldResult({
        field: fields[0],
        result: {
          text: "",
          fieldValidation: {
            action: "clear",
            accepted: false,
            reason: "财务与经营数据没有可验证的经营或财务指标"
          }
        }
      });
    }
  });

  assert.equal(result.sections.核心业务, "面向科研人员提供 AI 工具。");
  assert.equal(result.sections.财务与经营数据, "");
  assert.equal(result.formattedSections.财务与经营数据, null);
  assert.equal(result.companyIntro, "现有公司简介");
  assert.equal(result.companyIntroData.basicInfo.公司名称, "Mirendil");
  assert.equal(result.generationState.status, "incomplete");
  assert.equal(result.generationState.timeoutFailures, 2);
  assert.equal(result.generationState.open, true);
  assert.deepEqual(result.clearedSections, ["财务与经营数据"]);
  assert.equal(result.engine, "deepseek");
  assert.equal(
    auditEvents.some((event) => event.type === "model.deepseek.progressive_success"
      && event.detail.fields === 0
      && event.detail.clearedFields === 1
      && event.detail.clearedSections[0] === "财务与经营数据"),
    true
  );
});

test("progressive analysis keeps basic info and generated fields when observers fail", async () => {
  const context = { reportProgress: async () => { throw new Error("progress offline"); } };
  let generations = 0;
  const service = createCompanyProfileProgressiveAnalysisService({ getRuntimeEnvValue: () => "0" });
  const result = await service.analyzeCompanyFieldsProgressively({
    material: { title: "资料", companyName: "测试公司", text: "证据" }, context,
    fallback: { title: "测试公司", sections: { 核心业务: "原内容" } }, config: { model: "m" },
    appendAuditEvent: async () => { throw new Error("audit offline"); },
    normalizeResult: value => value, isAbortError: () => false,
    callCompanyBasicInfoModel: async () => ({ 公司名称: "测试公司" }),
    generateCompanyFieldsOneByOne: async ({ onFieldResult }) => {
      generations++;
      await onFieldResult({ field: { kind: "section", name: "核心业务" }, result: { text: "来源确认的新业务正文" } });
    }
  });
  assert.equal(result.engine, "deepseek");
  assert.equal(result.sections.核心业务, "来源确认的新业务正文");
  assert.equal(result.companyIntroData.basicInfo.公司名称, "测试公司");
  assert.equal(generations, 1);
  assert.equal(context.modelCallWarnings.filter(w => w.code === "COMPANY_ANALYSIS_PROGRESS_FAILED").length, 2);
  assert(context.modelCallWarnings.some(w => w.code === "COMPANY_ANALYSIS_AUDIT_FAILED"));
});
