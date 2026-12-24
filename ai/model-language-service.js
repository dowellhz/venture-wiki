const { observeModelCall } = require("../shared/model-call-observation.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { executeCompanyModelRequest } = require("./company-model-checkpoint-request.js");
const {
  protectTranslationCitations,
  recordTranslationCitationMappings,
  restoreTranslationCitations
} = require("../text/translation-citation-service.js");
const {
  buildTranslationTerminologyInstruction,
  normalizeGeneratedTerminology,
  protectTranslationTerminology,
  restoreTranslationTerminology
} = require("../text/translation-terminology-service.js");

function createModelLanguageService({
  readRuntimeEnv = () => "",
  appendAuditEvent = async () => {},
  signalWithTimeout,
  isAbortError,
  modelRequestUrl,
  parseJsonObject,
  traceModelPrompt = async () => {},
  traceModelResponse = async () => {},
  normalizeFieldText = (value) => String(value || "").trim(),
  fetchImpl = (...args) => fetch(...args)
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  async function translateModelInputToChineseIfNeeded({
    material = {},
    modelInput = "",
    context = {},
    config = {},
    apiKey = ""
  } = {}) {
    const text = String(modelInput || "");
    const languageProfile = detectLanguageProfile(text);
    if (!shouldTranslateToChinese(languageProfile, readRuntimeEnv)) {
      return { text, translated: false, detectedLanguage: languageProfile.language, languageProfile };
    }
    await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
      stage: "language-normalize",
      stageIndex: 2,
      message: `检测到「${material.title || "资料"}」主要为英文，正在先翻译为中文再结构化。`,
      detail: `英文占比：${Math.round(languageProfile.englishRatio * 100)}%`
    }));
    try {
      const timeoutMs = Number(readRuntimeEnv("DEEPSEEK_TRANSLATION_TIMEOUT_MS") || 30000);
      const inputText = text.slice(0, Number(readRuntimeEnv("DEEPSEEK_TRANSLATION_MAX_INPUT_CHARS") || 70000));
      const protectedInput = protectTranslationCitations(inputText, material);
      const protectedTerminology = protectTranslationTerminology(protectedInput.text);
      const messages = buildTranslationMessages({ readRuntimeEnv, material, text: protectedTerminology.text });
      const auditMeta = { file: material.title || "", companyName: material.companyName || "" };
      const execution = await executeCompanyModelRequest({
        config,
        apiKey,
        label: "英文资料翻译",
        operation: "source_translation",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs,
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage: recordTokenUsage,
        tracePrompt: traceModelPrompt,
        traceResponse: traceModelResponse,
        auditMeta,
        usage: { type: "入库生成", meta: auditMeta },
        httpErrorLabel: "DeepSeek translation",
        parseResponse: (payload) => {
          const parsed = parseJsonObject(payload.choices?.[0]?.message?.content || "{}");
          if (!String(parsed.translatedText || parsed.text || "").trim()) {
            throw new Error("DeepSeek translation returned empty text");
          }
          return parsed;
        }
      }, "translation:source:v1", { validateValue: validateTranslationResult });
      const parsed = execution.value;
      const translatedText = String(parsed.translatedText || parsed.text || "").trim();
      const terminologyRestoredText = restoreTranslationTerminology(
        translatedText.slice(0, 70000),
        protectedTerminology
      );
      const restored = restoreTranslationCitations(terminologyRestoredText, protectedInput);
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.source_translation.success", {
        actor: "DeepSeek",
        file: material.title || "",
        companyName: material.companyName || "",
        sourceLanguage: parsed.sourceLanguage || languageProfile.language,
        englishRatio: languageProfile.englishRatio
      }));
      return {
        text: restored.text,
        translated: true,
        detectedLanguage: parsed.sourceLanguage || languageProfile.language,
        languageProfile,
        citationMappings: restored.citationMappings
      };
    } catch (error) {
      if (context.signal?.aborted && isAbortError(error)) throw error;
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.source_translation.fallback", {
        actor: "系统",
        file: material.title || "",
        companyName: material.companyName || "",
        reason: error.message,
        englishRatio: languageProfile.englishRatio
      }));
      await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
        stage: "language-normalize",
        stageIndex: 2,
        status: "warn",
        message: "英文资料翻译失败，继续使用原文结构化。",
        detail: error.message
      }));
      return { text, translated: false, detectedLanguage: languageProfile.language, languageProfile };
    }
  }

  async function translateGeneratedCompanyTextIfNeeded({
    text = "",
    fieldName = "",
    title = "",
    material = {},
    context = {},
    config = {},
    apiKey = ""
  } = {}) {
    const value = normalizeGeneratedTerminology(String(text || "").trim());
    if (!value || !shouldTranslateGeneratedCompanyText(value, readRuntimeEnv)) return value;
    try {
      const timeoutMs = Number(readRuntimeEnv("DEEPSEEK_FIELD_TRANSLATION_TIMEOUT_MS") || 15000);
      const inputText = value.slice(0, Number(readRuntimeEnv("DEEPSEEK_FIELD_TRANSLATION_MAX_INPUT_CHARS") || 12000));
      const protectedInput = protectTranslationCitations(inputText, material);
      const protectedTerminology = protectTranslationTerminology(protectedInput.text);
      const messages = buildGeneratedFieldTranslationMessages({
        readRuntimeEnv,
        text: protectedTerminology.text,
        fieldName,
        title,
        material
      });
      const auditMeta = { file: material.title || "", field: fieldName };
      const execution = await executeCompanyModelRequest({
        config,
        apiKey,
        label: `字段中文化「${fieldName}」`,
        operation: "field_translation",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs,
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage: recordTokenUsage,
        tracePrompt: traceModelPrompt,
        traceResponse: traceModelResponse,
        auditMeta,
        usage: { type: "入库生成", meta: auditMeta },
        httpErrorLabel: "DeepSeek field translation",
        parseResponse: (payload) => {
          const parsed = parseJsonObject(payload.choices?.[0]?.message?.content || "{}");
          const translatedText = normalizeFieldText(parsed.text || parsed.translatedText || "");
          if (!translatedText) throw new Error("DeepSeek field translation returned empty text");
          return { text: translatedText };
        }
      }, `translation:field:v1:${fieldName}`, { validateValue: validateTranslationResult });
      const translatedText = execution.value.text;
      const terminologyRestoredText = restoreTranslationTerminology(translatedText, protectedTerminology);
      const restored = restoreTranslationCitations(terminologyRestoredText, protectedInput);
      recordTranslationCitationMappings(context, restored.citationMappings, {
        stage: "field_translation",
        fieldName
      });
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.field_translation.success", {
        actor: "DeepSeek",
        file: material.title || "",
        companyName: title || material.companyName || "",
        field: fieldName
      }));
      return normalizeGeneratedTerminology(restored.text);
    } catch (error) {
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.field_translation.fallback", {
        actor: "系统",
        file: material.title || "",
        companyName: title || material.companyName || "",
        field: fieldName,
        reason: error.message
      }));
      return value;
    }
  }

  return {
    translateModelInputToChineseIfNeeded,
    translateGeneratedCompanyTextIfNeeded
  };
}

function validateTranslationResult(value) {
  if (!String(value.text || value.translatedText || "").trim()) throw new Error("Translation checkpoint contains no usable text");
}

function buildTranslationMessages({ readRuntimeEnv = () => "", material = {}, text = "" } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是企业 Wiki 入库前的资料翻译器。",
        "任务：把用户提供的英文资料翻译成中文资料正文，再交给后续结构化抽取。",
        "只做翻译和轻度去噪，不新增事实、不总结压缩、不改变金额、日期、产品名、公司名、人名、药品代号、股票代码、URL、来源编号和表格结构。",
        "形如 ⟦EW_CITATION_0_S1⟧ 的引用占位符必须原样、原位置、逐个保留，不得翻译、改写、合并或删除。",
        buildTranslationTerminologyInstruction(),
        "网页导航、登录注册、页脚版权、菜单项等明显噪声可以删减；业务事实、管理团队、融资、财务、临床阶段、风险必须保留。",
        "输出 JSON 对象：{\"sourceLanguage\":\"english\",\"translatedText\":\"中文资料正文\"}。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `指定公司名称：${material.companyName || "未指定"}`,
        `文件名：${material.title || "未命名资料"}`,
        "",
        "请将下面资料翻译成中文，保留事实粒度和结构：",
        "",
        String(text || "").slice(0, Number(readRuntimeEnv("DEEPSEEK_TRANSLATION_MAX_INPUT_CHARS") || 70000))
      ].join("\n")
    }
  ];
}

function detectLanguageProfile(value = "") {
  const text = String(value || "");
  const asciiLetters = (text.match(/[A-Za-z]/g) || []).length;
  const chineseChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const meaningfulChars = asciiLetters + chineseChars;
  const englishRatio = meaningfulChars ? asciiLetters / meaningfulChars : 0;
  const chineseRatio = meaningfulChars ? chineseChars / meaningfulChars : 0;
  return {
    asciiLetters,
    chineseChars,
    meaningfulChars,
    englishRatio,
    chineseRatio,
    language: englishRatio >= 0.55 && asciiLetters >= 500 ? "english" : (chineseRatio >= 0.35 ? "chinese" : "mixed")
  };
}

function shouldTranslateToChinese(profile = {}, readRuntimeEnv = () => "") {
  if (String(readRuntimeEnv("DEEPSEEK_TRANSLATE_ENGLISH_SOURCES") || "1") === "0") return false;
  return profile.asciiLetters >= Number(readRuntimeEnv("DEEPSEEK_TRANSLATION_MIN_ENGLISH_CHARS") || 800)
    && profile.englishRatio >= Number(readRuntimeEnv("DEEPSEEK_TRANSLATION_MIN_ENGLISH_RATIO") || 0.62)
    && profile.chineseRatio < Number(readRuntimeEnv("DEEPSEEK_TRANSLATION_MAX_CHINESE_RATIO") || 0.25);
}

function buildGeneratedFieldTranslationMessages({ readRuntimeEnv = () => "", text = "", fieldName = "", title = "", material = {} } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是企业 Wiki 的字段中文化编辑。",
        "任务：把单个字段正文改写/翻译为中文自然语言，再交给后续入库。",
        "只做翻译和轻度去噪，不新增事实、不总结压缩、不改变金额、日期、产品名、公司名、人名、药品代号、股票代码、URL 和 Markdown 表格结构。",
        "形如 ⟦EW_CITATION_0_S1⟧ 的引用占位符必须原样、原位置、逐个保留，不得翻译、改写、合并或删除。",
        buildTranslationTerminologyInstruction(),
        "输出 JSON 对象：{\"text\":\"中文字段正文\"}。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `指定公司名称：${title || material.companyName || "未指定"}`,
        `字段：${fieldName}`,
        `文件名：${material.title || "未命名资料"}`,
        "",
        "请将下面字段正文中文化：",
        "",
        String(text || "").slice(0, Number(readRuntimeEnv("DEEPSEEK_FIELD_TRANSLATION_MAX_INPUT_CHARS") || 12000))
      ].join("\n")
    }
  ];
}

function shouldTranslateGeneratedCompanyText(value = "", readRuntimeEnv = () => "") {
  if (String(readRuntimeEnv("DEEPSEEK_TRANSLATE_ENGLISH_SOURCES") || "1") === "0") return false;
  const profile = detectLanguageProfile(value);
  return profile.asciiLetters >= Number(readRuntimeEnv("DEEPSEEK_FIELD_TRANSLATION_MIN_ENGLISH_CHARS") || 80)
    && profile.englishRatio >= Number(readRuntimeEnv("DEEPSEEK_FIELD_TRANSLATION_MIN_ENGLISH_RATIO") || 0.42);
}

module.exports = {
  createModelLanguageService,
  buildTranslationMessages,
  detectLanguageProfile,
  shouldTranslateToChinese,
  buildGeneratedFieldTranslationMessages,
  shouldTranslateGeneratedCompanyText
};
