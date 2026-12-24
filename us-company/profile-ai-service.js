const { recordTokenUsage } = require("../shared/token-usage-service.js");
const {
  executeCompanyModelRequest,
  modelLanguageService,
  parseJsonObject,
  resolveModelRequestUrl: modelRequestUrl,
  traceModelPrompt,
  traceModelResponse
} = require("../ai/public.js");
const { createProfileBasicInfoAiService } = require("./profile-basic-info-ai-service.js");
const { createProfileFieldAiService } = require("./profile-field-ai-service.js");
const { createProfileFieldGenerationService } = require("./profile-field-generation-service.js");
const { buildModelInputWithTimeout } = require("./profile-model-input-service.js");
const { createProfileProgressiveAnalysisService } = require("./profile-progressive-analysis-service.js");
const { normalizeFieldText } = require("./profile-field-result-service.js");
const {
  createProfileSectionTraceService
} = require("./profile-section-trace-service.js");
const { createProfileMarkdownAiService } = require("./profile-markdown-ai-service.js");
const { createProfileRadarNormalizerAiService } = require("./profile-radar-normalizer-ai-service.js");
const {
  buildSourcePriorityText,
  buildSystemPromptWithMaterialInstructions
} = require("../shared-ai/model-analysis-prompt-utils.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { recordTextCitationMappings } = require("../text/public.js");
function createModelAnalysisService({
  getModelConfig,
  appendAuditEvent,
  buildSystemPrompt,
  buildModelInput,
  analyzeLocally,
  normalizeResult,
  normalizeType,
  isAbortError,
  signalWithTimeout,
  readRuntimeEnv = () => "",
  fetchImpl
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const {
    reportCompanyFieldFailure,
    traceUsCompanySectionState
  } = createProfileSectionTraceService({
    getRuntimeEnvValue: readRuntimeEnv,
    createAuditRecorder
  });
  const languageService = modelLanguageService.createModelLanguageService({
    readRuntimeEnv,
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
  const markdownService = createProfileMarkdownAiService({
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout,
    isAbortError,
    modelRequestUrl,
    readRuntimeEnv,
    fetchImpl
  });
  const radarNormalizerService = createProfileRadarNormalizerAiService({
    getModelConfig,
    appendAuditEvent,
    signalWithTimeout,
    isAbortError,
    modelRequestUrl,
    parseJsonObject,
    readRuntimeEnv,
    fetchImpl
  });
  const basicInfoService = createProfileBasicInfoAiService({
    appendAuditEvent,
    signalWithTimeout,
    modelRequestUrl,
    parseJsonObject,
    readRuntimeEnv,
    fetchImpl
  });
  const fieldAiService = createProfileFieldAiService({
    appendAuditEvent,
    signalWithTimeout,
    modelRequestUrl,
    parseJsonObject,
    languageService,
    readRuntimeEnv,
    fetchImpl
  });
  const fieldGenerationService = createProfileFieldGenerationService({
    reportCompanyFieldFailure
  });
  const progressiveAnalysisService = createProfileProgressiveAnalysisService({
    getRuntimeEnvValue: readRuntimeEnv,
    createAuditRecorder,
    traceUsCompanySectionState
  });

  async function analyzeMaterial(material, context = {}) {
    const fallback = analyzeLocally(material);
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    if ((!apiKey && config.requiresApiKey !== false) || !material.text?.trim()) return fallback;
    context.reportProgress?.({
      stage: "rag-build",
      stageIndex: 2,
      message: `正在构建 RAG 证据和模型输入「${material.title || "未命名资料"}」。`,
      detail: `RAG 超时：${Number(readRuntimeEnv("RAG_MODEL_INPUT_TIMEOUT_MS") || 20000)}ms`
    });
    const modelInput = await buildModelInputWithTimeout(material, context, {
      readRuntimeEnv,
      buildModelInput,
      appendAuditEvent,
      signalWithTimeout,
      normalizeInput: (text) => String(text || "").slice(0, 60000)
    });
    const normalizedModelInput = await languageService.translateModelInputToChineseIfNeeded({
      material,
      modelInput,
      context,
      config,
      apiKey
    });
    const analysisMaterial = normalizedModelInput.translated
      ? { ...material, text: normalizedModelInput.text, languageNormalizedFrom: normalizedModelInput.detectedLanguage || "english" }
      : material;

    context.reportProgress?.({
      stage: "ai-analysis",
      stageIndex: 2,
      message: `正在调用 DeepSeek 结构化整理「${material.title || "未命名资料"}」。`,
      detail: `模型超时：${Number(readRuntimeEnv("DEEPSEEK_ANALYSIS_TIMEOUT_MS") || 30000)}ms`
    });
    const effectiveBuildSystemPrompt = (inputMaterial) => buildSystemPromptWithMaterialInstructions(buildSystemPrompt, inputMaterial);
    if (material.companyName && readRuntimeEnv("DEEPSEEK_PROGRESSIVE_FIELDS") !== "0") {
      const progressive = await progressiveAnalysisService.analyzeCompanyFieldsProgressively({
        material: analysisMaterial,
        context,
        fallback,
        config,
        apiKey,
        modelInput: normalizedModelInput.text,
        sourcePriorityText: material.sourcePriorityText || buildSourcePriorityText(material),
        buildSystemPrompt: effectiveBuildSystemPrompt,
        appendAuditEvent,
        signalWithTimeout,
        normalizeResult,
        normalizeType,
        languageService,
        isAbortError,
        callCompanyBasicInfoModel: basicInfoService.callCompanyBasicInfoModel,
        callCompanyFieldModel: fieldAiService.callCompanyFieldModel,
        callCompanyFieldGroupModel: fieldAiService.callCompanyFieldGroupModel,
        generateCompanyFieldsOneByOne: fieldGenerationService.generateCompanyFieldsOneByOne,
        generateCompanyFieldsByGroup: fieldGenerationService.generateCompanyFieldsByGroup
      });
      if (progressive) {
        recordResultCitationMappings(context, progressive, analysisMaterial);
        return attachTranslationCitationMappings(progressive, normalizedModelInput, context);
      }
    }
    try {
      const sourcePriorityText = material.sourcePriorityText || buildSourcePriorityText(material);
      if (typeof fetchImpl !== "function") throw new Error("US company model network client unavailable");
      const execution = await executeCompanyModelRequest({
        config,
        apiKey,
        label: "US 公司材料结构化",
        operation: "analysis",
        temperature: 0.1,
        responseFormat: { type: "json_object" },
        messages: [
            {
              role: "system",
              content: effectiveBuildSystemPrompt(material)
            },
            {
              role: "user",
              content: [
                `指定公司名称：${material.companyName || "未指定"}`,
                `文件名：${material.title}`,
                `来源优先级：${sourcePriorityText}`,
                "整理要求：严格按系统规则抽取，不是写摘要。先识别资料类型，再按 Wiki 栏目逐项抽取事实，最后输出 JSON。",
                "字段覆盖自检：如果来源包含招股书关键摘录、招股说明书、IPO、申报稿、财报、投融资 Memo 等强结构资料，必须检查公司简介、CEO、创始团队、核心业务、商业模式、本轮融资、融资历史、财务与经营数据、行业地位、竞争对手、近期动态、风险与问题、观点是否有对应证据；有证据的栏目不得写无证据。",
                "输出的 companyIntro 和 sections 必须是可直接进入审核的成稿：自然分段、语句完整、去掉拼接痕迹、重复句和 OCR/网页断行；不得新增来源中没有的事实。",
                "",
                "已清洗资料正文：",
                normalizedModelInput.text
              ].join("\n")
            }
        ],
        timeoutMs: Number(readRuntimeEnv("DEEPSEEK_ANALYSIS_TIMEOUT_MS") || 30000),
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage: recordTokenUsage,
        readRuntimeEnv,
        auditMeta: { file: material.title || "" },
        usage: { type: "入库生成", meta: { file: material.title || "" } },
        httpErrorLabel: "DeepSeek",
        parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "")
      }, "us-profile:whole", { inputRevisionData: {
        companyName: material.companyName || "", materialTitle: material.title || ""
      } });
      const parsed = execution.value;
      await audit.record("model.deepseek.success", {
        actor: "DeepSeek",
        file: material.title,
        model: config.model
      });
      context.reportProgress?.({
        stage: "ai-analysis",
        stageIndex: 2,
        message: `DeepSeek 已完成「${material.title || "未命名资料"}」结构化整理。`,
        detail: `模型：${config.model}`
      });
      const parsedCompanyIntro = parsed.companyIntro || "";
      const normalized = normalizeResult({
        ...fallback,
        ...parsed,
        type: normalizeType(parsed.type) || fallback.type,
        sections: parsed.sections && typeof parsed.sections === "object" ? parsed.sections : fallback.sections,
        formattedSections: parsed.formattedSections && typeof parsed.formattedSections === "object" ? parsed.formattedSections : fallback.formattedSections,
        companyIntro: isTransactionTermsCompanyIntro(parsedCompanyIntro) ? fallback.companyIntro : (parsedCompanyIntro || fallback.companyIntro),
        confidence: parsed.confidence || fallback.confidence,
        engine: "deepseek"
      });
      recordResultCitationMappings(context, normalized, analysisMaterial);
      return attachTranslationCitationMappings(normalized, normalizedModelInput, context);
    } catch (error) {
      if (context.signal?.aborted && isAbortError(error)) throw error;
      context.reportProgress?.({
        stage: "ai-analysis-fallback",
        stageIndex: 2,
        message: `DeepSeek 结构化失败，正在使用本地规则继续生成「${material.title || "未命名资料"}」。`,
        detail: error.message
      });
      await audit.record("model.deepseek.fallback", {
        actor: "系统",
        file: material.title,
        reason: error.message
      });
      return normalizeResult(fallback);
    }
  }

  return {
    analyzeMaterial,
    polishMarkdownEntry: markdownService.polishMarkdownEntry,
    summarizeMarkdownEntry: markdownService.summarizeMarkdownEntry,
    normalizeUsCompanyRadarCandidate: radarNormalizerService.normalizeUsCompanyRadarCandidate
  };
}

function isTransactionTermsCompanyIntro(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  const templateSignals = (value.match(/\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
  const transactionSignals = [
    /受让[^。；\n]{0,80}老股/,
    /Key\s*Terms/i,
    /主要条款/,
    /反稀释/,
    /优先清算权/,
    /优先认购权/,
    /老股权利/,
    /回购权/
  ].filter((pattern) => pattern.test(value)).length;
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

function recordResultCitationMappings(context = {}, result = {}, material = {}) {
  const values = [
    ["摘要", result.summary],
    ["公司介绍", result.companyIntro],
    ...Object.entries(result.sections || {}),
    ...Object.entries(result.companyIntroData?.basicInfo || {})
  ];
  for (const [fieldName, value] of values) {
    recordTextCitationMappings(context, String(value || ""), material, {
      stage: "profile_generation",
      fieldName
    });
  }
}

module.exports = {
  attachTranslationCitationMappings,
  recordResultCitationMappings,
  createModelAnalysisService,
  parseJsonObject,
  buildSourcePriorityText,
  isTransactionTermsCompanyIntro,
  buildModelInputWithTimeout,
  detectLanguageProfile: modelLanguageService.detectLanguageProfile,
  shouldTranslateToChinese: modelLanguageService.shouldTranslateToChinese,
  shouldTranslateGeneratedCompanyText: modelLanguageService.shouldTranslateGeneratedCompanyText
};
