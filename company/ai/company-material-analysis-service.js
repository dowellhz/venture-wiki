"use strict";

const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const { timeOperation, timingMetaFromMaterial } = require("../../shared/timing-service.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  isOperationBudgetExceededError
} = require("../../shared/operation-time-budget.js");
const {
  buildModelInputWithTimeout,
  executeCompanyModelRequest,
  modelLanguageService,
  observeModelCall,
  traceModelPrompt,
  traceModelResponse
} = require("../../ai/public.js");
const { createCompanyProfileBasicInfoAiService } = require("./company-profile-basic-info-ai-service.js");
const { createCompanyProfileFieldAiService } = require("./company-profile-field-ai-service.js");
const { createCompanyProfileFieldGenerationService } = require("./company-profile-field-generation-service.js");
const { createCompanyProfileProgressiveAnalysisService } = require("./company-profile-progressive-analysis-service.js");
const {
  createCompanyFieldContentValidationService
} = require("../quality/company-field-content-validation-service.js");
const {
  createCompanyFinancingCandidateFallbackService
} = require("../company-financing-candidate-fallback-service.js");
const { normalizeFieldText } = require("./company-profile-field-result-service.js");
const {
  buildSourcePriorityText,
  buildSystemPromptWithMaterialInstructions
} = require("../../shared-ai/model-analysis-prompt-utils.js");
const {
  markUnverifiedCompanyFallback
} = require("./company-analysis-fallback-policy.js");
const {
  buildStartupResearchPlanningInstruction
} = require("../../shared-company/research/startup-research-methodology.js");

function createCompanyMaterialAnalysisService({
  getModelConfig,
  appendAuditEvent,
  buildSystemPrompt,
  buildModelInput,
  analyzeLocally,
  normalizeResult,
  normalizeType,
  isAbortError,
  signalWithTimeout,
  modelRequestUrl,
  parseJsonObject,
  getRuntimeValue = () => "",
  fetchImpl = (...args) => fetch(...args)
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const languageService = modelLanguageService.createModelLanguageService({
    readRuntimeEnv: getRuntimeValue,
    appendAuditEvent,
    signalWithTimeout,
    isAbortError,
    modelRequestUrl,
    parseJsonObject,
    traceModelPrompt,
    traceModelResponse,
    normalizeFieldText,
    fetchImpl
  });
  const basicInfoService = createCompanyProfileBasicInfoAiService({ readRuntimeEnv: getRuntimeValue, appendAuditEvent, signalWithTimeout, modelRequestUrl, parseJsonObject, fetchImpl });
  const fieldAiService = createCompanyProfileFieldAiService({ readRuntimeEnv: getRuntimeValue, appendAuditEvent, signalWithTimeout, modelRequestUrl, parseJsonObject, languageService, fetchImpl });
  const fieldGenerationService = createCompanyProfileFieldGenerationService({
    reportCompanyFieldFailure,
    fieldContentValidationService: createCompanyFieldContentValidationService(),
    fieldFallbackService: createCompanyFinancingCandidateFallbackService()
  });
  const progressiveAnalysisService = createCompanyProfileProgressiveAnalysisService({ getRuntimeEnvValue: getRuntimeValue });

  async function analyzeMaterial(material, context = {}) {
    const warnings = structuredClone((context.analysisMaterialOverride || material).modelCheckpointWarnings || []);
    context = { ...context, companyModelCheckpointWarnings: warnings, modelCallWarnings: warnings };
    const finish = value => warnings.length ? { ...value, modelCheckpointWarnings: structuredClone(warnings) } : value;
    const inputMaterial = context.analysisMaterialOverride || material;
    const fallback = context.analysisFallback || analyzeLocally(inputMaterial);
    const config = getModelConfig();
    const apiKey = config.apiKey || getRuntimeValue("DEEPSEEK_API_KEY") || "";
    if ((!apiKey && config.requiresApiKey !== false) || !inputMaterial.text?.trim()) {
      const reason = !inputMaterial.text?.trim() ? "empty_material" : "model_credentials_unavailable";
      const retained = markUnverifiedCompanyFallback(fallback, reason);
      if (retained !== fallback) {
        await audit.record("model.deepseek.unverified_company_fallback", {
          actor: "系统",
          file: inputMaterial.title || "",
          companyName: inputMaterial.companyName || fallback.title || "",
          reason
        });
      }
      return finish(retained);
    }
    const normalizedModelInput = await buildNormalizedModelInput({ material: inputMaterial, context, config, apiKey });
    const analysisMaterial = normalizedModelInput.translated
      ? { ...inputMaterial, text: normalizedModelInput.text, languageNormalizedFrom: normalizedModelInput.detectedLanguage || "english" }
      : inputMaterial;

    await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
      stage: "ai-analysis",
      stageIndex: 2,
      message: `正在调用 DeepSeek 结构化整理「${inputMaterial.title || "未命名资料"}」。`,
      detail: `模型超时：${Number(getRuntimeValue("DEEPSEEK_ANALYSIS_TIMEOUT_MS") || 30000)}ms`
    }));
    const effectiveBuildSystemPrompt = (inputMaterial) => buildSystemPromptWithMaterialInstructions(buildSystemPrompt, inputMaterial);
    const targeted = context.restrictAnalysisToTargetFields === true
      && (context.analysisTargetSections?.length || context.targetFields?.length);
    if (inputMaterial.companyName && (targeted || getRuntimeValue("DEEPSEEK_PROGRESSIVE_FIELDS") !== "0")) {
      const progressive = await timeModelAnalysis("progressiveCompanyFields", "逐字段公司生成", context, inputMaterial, appendAuditEvent, () => (
        progressiveAnalysisService.analyzeCompanyFieldsProgressively({
          material: analysisMaterial,
          context,
          fallback,
          config,
          apiKey,
          modelInput: normalizedModelInput.text,
          sourcePriorityText: inputMaterial.sourcePriorityText || buildSourcePriorityText(inputMaterial),
          buildSystemPrompt: effectiveBuildSystemPrompt,
          appendAuditEvent,
          signalWithTimeout,
          normalizeResult,
          languageService,
          isAbortError,
          callCompanyBasicInfoModel: basicInfoService.callCompanyBasicInfoModel,
          callCompanyFieldModel: fieldAiService.callCompanyFieldModel,
          callCompanyFieldGroupModel: fieldAiService.callCompanyFieldGroupModel,
          generateCompanyFieldsOneByOne: fieldGenerationService.generateCompanyFieldsOneByOne,
          generateCompanyFieldsByGroup: fieldGenerationService.generateCompanyFieldsByGroup
        })
      ));
      if (progressive) return finish(attachTranslationCitationMappings(progressive, normalizedModelInput, context));
      if (context.companyGenerationBudget?.expired?.()) {
        await audit.record("model.deepseek.company_generation_budget_fallback", {
          actor: "系统",
          file: inputMaterial.title || "",
          companyName: inputMaterial.companyName || "",
          budget: context.companyGenerationBudget.snapshot?.() || {}
        });
        return finish(normalizeResult(markGenerationBudgetIncomplete(fallback)));
      }
      if (targeted) {
        await audit.record("model.deepseek.targeted_fallback", {
          actor: "系统",
          file: inputMaterial.title,
          targetSections: context.analysisTargetSections || context.targetFields || [],
          reason: "定点字段没有返回可用结果，保留现有内容"
        });
        return finish(normalizeResult(fallback));
      }
    }
    const result = await analyzeMaterialAsWhole({ material: inputMaterial, context, fallback, config, apiKey, normalizedModelInput, effectiveBuildSystemPrompt });
    return finish(attachTranslationCitationMappings(result, normalizedModelInput, context));
  }

  async function buildNormalizedModelInput({ material, context, config, apiKey }) {
    await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
      stage: "rag-build",
      stageIndex: 2,
      message: `正在构建 RAG 证据和模型输入「${material.title || "未命名资料"}」。`,
      detail: `RAG 超时：${Number(getRuntimeValue("RAG_MODEL_INPUT_TIMEOUT_MS") || 20000)}ms`
    }));
    const modelInput = await timeModelAnalysis("buildModelInput", "构建 RAG 模型输入", context, material, appendAuditEvent, () => (
      buildModelInputWithTimeout(material, context, {
        readRuntimeEnv: getRuntimeValue,
        buildModelInput,
        audit,
        appendAuditEvent,
        signalWithTimeout,
        normalizeInput: (text) => String(text || "").slice(0, 60000)
      })
    ));
    const cache = context.companyAnalysisCache;
    if (cache?.modelInput === modelInput && cache.normalizedModelInput) {
      await audit.record("model.source_translation.reused", {
        actor: "系统",
        file: material.title || "",
        companyName: material.companyName || "",
        inputLength: String(modelInput || "").length
      });
      return cache.normalizedModelInput;
    }
    const normalized = await timeModelAnalysis("translateModelInput", "模型输入语言归一", context, material, appendAuditEvent, () => (
      languageService.translateModelInputToChineseIfNeeded({ material, modelInput, context, config, apiKey })
    ));
    if (cache && typeof cache === "object") {
      cache.modelInput = modelInput;
      cache.normalizedModelInput = normalized;
    }
    return normalized;
  }

  async function analyzeMaterialAsWhole({ material, context, fallback, config, apiKey, normalizedModelInput, effectiveBuildSystemPrompt }) {
    try {
      const timeoutMs = Number(getRuntimeValue("DEEPSEEK_ANALYSIS_TIMEOUT_MS") || 30000);
      const sourcePriorityText = material.sourcePriorityText || buildSourcePriorityText(material);
      const execution = await executeCompanyModelRequest({
        config,
        apiKey,
        label: "公司材料结构化",
        operation: "analysis",
        messages: buildWholeAnalysisMessages({ material, sourcePriorityText, normalizedModelInput, effectiveBuildSystemPrompt }),
        temperature: 0.1,
        responseFormat: { type: "json_object" },
        timeoutMs,
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage: recordTokenUsage,
        readRuntimeEnv: getRuntimeValue,
        auditMeta: { file: material.title || "" },
        usage: { type: "入库生成", meta: { file: material.title || "" } },
        httpErrorLabel: "DeepSeek",
        parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "")
      }, "whole-analysis");
      const parsed = execution.value;
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () =>
        audit.record("model.deepseek.success", { actor: "DeepSeek", file: material.title, model: config.model }));
      await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () =>
        context.reportProgress?.({ stage: "ai-analysis", stageIndex: 2, message: `DeepSeek 已完成「${material.title || "未命名资料"}」结构化整理。`, detail: `模型：${config.model}` }));
      const parsedCompanyIntro = parsed.companyIntro || "";
      return normalizeResult({
        ...fallback,
        ...parsed,
        type: normalizeType(parsed.type) || fallback.type,
        sections: parsed.sections && typeof parsed.sections === "object" ? parsed.sections : fallback.sections,
        formattedSections: parsed.formattedSections && typeof parsed.formattedSections === "object" ? parsed.formattedSections : fallback.formattedSections,
        companyIntro: isTransactionTermsCompanyIntro(parsedCompanyIntro) ? fallback.companyIntro : (parsedCompanyIntro || fallback.companyIntro),
        confidence: parsed.confidence || fallback.confidence,
        engine: "deepseek"
      });
    } catch (error) {
      if (context.signal?.aborted && isAbortError(error)) throw error;
      await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () =>
        context.reportProgress?.({ stage: "ai-analysis-fallback", stageIndex: 2, message: `DeepSeek 结构化失败，正在使用本地规则继续生成「${material.title || "未命名资料"}」。`, detail: error.message }));
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () =>
        audit.record("model.deepseek.fallback", { actor: "系统", file: material.title, reason: error.message }));
      return normalizeResult(
        isOperationBudgetExceededError(error) || context.companyGenerationBudget?.expired?.()
          ? markGenerationBudgetIncomplete(fallback)
          : markUnverifiedCompanyFallback(fallback, "model_request_failed")
      );
    }
  }

  return { analyzeMaterial };
}

function markGenerationBudgetIncomplete(result = {}) {
  return {
    ...result,
    generationState: {
      ...(result.generationState || {}),
      status: "incomplete",
      budgetExceeded: true
    }
  };
}

function buildWholeAnalysisMessages({ material, sourcePriorityText, normalizedModelInput, effectiveBuildSystemPrompt }) {
  return [
    { role: "system", content: effectiveBuildSystemPrompt(material) },
    { role: "user", content: [
      `指定公司名称：${material.companyName || "未指定"}`,
      `文件名：${material.title}`,
      `来源优先级：${sourcePriorityText}`,
      "整理要求：严格按系统规则抽取，不是写摘要。先识别资料类型，再按 Wiki 栏目逐项抽取事实，最后输出 JSON。",
      "字段覆盖自检：如果来源包含招股书关键摘录、招股说明书、IPO、申报稿、财报、投融资 Memo 等强结构资料，必须检查公司简介、CEO、创始团队、核心业务、产品与服务、技术与产品壁垒、商业模式、竞争格局与差异化、本轮融资、融资历史、财务与经营数据、行业地位、近期动态、风险与问题、观点是否有对应证据；有证据的栏目不得写无证据。",
      buildStartupResearchPlanningInstruction(),
      "输出的 companyIntro 和 sections 必须是可直接进入审核的成稿：自然分段、语句完整、去掉拼接痕迹、重复句和 OCR/网页断行；不得新增来源中没有的事实。",
      "",
      "已清洗资料正文：",
      normalizedModelInput.text
    ].join("\n") }
  ];
}

function timeModelAnalysis(operation, label, context, material, appendAuditEvent, run) {
  return timeOperation({ appendAuditEvent, eventType: "ingest.company_generation.timing", operation: `modelAnalysis.${operation}`, label, context, meta: timingMetaFromMaterial(material), run });
}

async function reportCompanyFieldFailure({ appendAuditEvent, context, title, material, field, error }) {
  const audit = createAuditRecorder(appendAuditEvent);
  const fieldStatus = /timeout|aborted|abort/i.test(String(error?.message || error || "")) ? "failed_timeout" : "failed_error";
  await audit.record("model.deepseek.field_fallback", { actor: "系统", file: material.title, field: field.name, fieldStatus, reason: error.message });
  await context.reportProgress?.({ stage: "field-update", stageIndex: 2, entryTitle: title, fieldKind: field.kind, field: field.name, fieldStatus, before: "", after: "", status: "failed", message: `「${field.name}」生成失败，继续处理其他字段。`, detail: error.message });
}

function isTransactionTermsCompanyIntro(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  const templateSignals = (value.match(/\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
  const transactionSignals = [/受让[^。；\n]{0,80}老股/, /Key\s*Terms/i, /主要条款/, /反稀释/, /优先清算权/, /优先认购权/, /老股权利/, /回购权/].filter((pattern) => pattern.test(value)).length;
  return transactionSignals >= 2 && templateSignals < 2;
}

function attachTranslationCitationMappings(result = {}, translation = {}, context = {}) {
  const mappings = [
    ...(Array.isArray(translation.citationMappings) ? translation.citationMappings : []),
    ...(Array.isArray(context.translationCitationMappings) ? context.translationCitationMappings : [])
  ];
  if (!mappings.length) return result;
  return {
    ...result,
    translationProvenance: {
      sourceLanguage: translation.detectedLanguage || "",
      citations: mappings
    }
  };
}

module.exports = {
  attachTranslationCitationMappings,
  buildModelInputWithTimeout,
  createCompanyMaterialAnalysisService,
  isTransactionTermsCompanyIntro,
  markGenerationBudgetIncomplete
};
