const { modelServiceFailure } = require("../shared/radar-service-recovery.js");
const {
  BASIC_INFO_SECTION,
  buildBasicInfoSectionData
} = require("../shared-company/company-intro-schema.js");
const { applyCompanyFieldResult } = require("./profile-field-result-service.js");
const { progressiveCompanyFields } = require("./profile-prompt-service.js");
const { classifyCompanyFieldResultStatus } = require("./profile-section-trace-service.js");
const { createLogger } = require("../shared/logger.js");

const defaultLogger = createLogger({ name: "us-company-profile-progressive" });

function createProfileProgressiveAnalysisService({
  getRuntimeEnvValue,
  createAuditRecorder,
  traceUsCompanySectionState,
  logger = defaultLogger
}) {
  async function analyzeCompanyFieldsProgressively({
    material,
    context,
    fallback,
    config,
    apiKey,
    modelInput,
    sourcePriorityText,
    buildSystemPrompt,
    appendAuditEvent,
    signalWithTimeout,
    normalizeResult,
    languageService,
    isAbortError,
    callCompanyBasicInfoModel,
    callCompanyFieldModel,
    callCompanyFieldGroupModel,
    generateCompanyFieldsOneByOne,
    generateCompanyFieldsByGroup
  }) {
    const audit = createAuditRecorder(appendAuditEvent);
    const title = String(material.companyName || fallback.title || material.title || "").trim();
    const targetSections = Array.isArray(context.targetSections) ? context.targetSections.filter(Boolean) : [];
    const targetedAnalysis = targetSections.length > 0;
    const fields = progressiveCompanyFields({ targetSections });
    const restored = context.profileProgress?.restore() || {};
    const sections = { ...(restored.sections || {}) };
    const formattedSections = { ...(restored.formattedSections || {}) };
    let companyIntroData = targetedAnalysis ? { ...(fallback.companyIntroData || {}) } : {};
    companyIntroData = restored.companyIntroData || companyIntroData;
    let summary = restored.summary || "";
    const completedFields = new Set((restored.completedFields || []).filter(name =>
      hasCompletedField(name, fields, { sections, formattedSections, summary, companyIntroData })));
    let generatedCount = completedFields.size;
    async function saveProgress(field) {
      const nextFields = [...new Set([...completedFields, field])];
      await context.profileProgress?.save({ title, summary, sections: { ...sections },
        formattedSections: { ...formattedSections }, companyIntroData, generatedCount, completedFields: nextFields });
      completedFields.add(field);
    }
    try {
      if (!targetedAnalysis && !completedFields.has("basicInfo")) {
        const basicInfoGenerated = await generateBasicInfo({
          title,
          material,
          context,
          config,
          apiKey,
          modelInput,
          sourcePriorityText,
          buildSystemPrompt,
          appendAuditEvent,
          isAbortError,
          audit,
          callCompanyBasicInfoModel,
          sections,
          formattedSections,
          companyIntroData,
          summary,
          traceUsCompanySectionState,
          logger
        });
        companyIntroData = basicInfoGenerated.companyIntroData;
        generatedCount += basicInfoGenerated.generatedCount;
        if (basicInfoGenerated.generatedCount) await saveProgress("basicInfo");
      }
      const handleFieldResult = async ({ field, result }) => {
        const applied = applyCompanyFieldResult({
          field,
          result,
          fallback,
          sections,
          formattedSections,
          currentSummary: summary
        });
        summary = applied.summary;
        if (applied.finalValue) {
          generatedCount += 1;
          await saveProgress(field.name);
        }
        traceGeneratedField({
          title,
          field,
          applied,
          summary,
          sections,
          companyIntroData,
          formattedSections,
          appendAuditEvent,
          context,
          traceUsCompanySectionState,
          logger
        });
      };
      await generateFields({
        fields: fields.filter((field) => !completedFields.has(field.name)),
        title,
        material,
        context,
        config,
        apiKey,
        modelInput,
        sourcePriorityText,
        buildSystemPrompt,
        signalWithTimeout,
        appendAuditEvent,
        languageService,
        isAbortError,
        onFieldResult: handleFieldResult,
        callCompanyFieldModel,
        callCompanyFieldGroupModel,
        generateCompanyFieldsOneByOne,
        generateCompanyFieldsByGroup,
        grouped: getRuntimeEnvValue("DEEPSEEK_PROGRESSIVE_GROUPS") !== "0"
      });
      if (!generatedCount) throw Object.assign(new Error("逐字段生成未返回有效字段"), {
        code: "US_PROFILE_NO_GENERATED_FIELDS"
      });
      await recordProgressiveSuccess({
        audit,
        material,
        config,
        title,
        summary,
        sections,
        companyIntroData,
        formattedSections,
        appendAuditEvent,
        generatedCount,
        traceUsCompanySectionState,
        logger
      });
      return normalizeResult({
        ...fallback,
        type: "公司",
        title,
        summary: summary || fallback.summary,
        sections: { ...(fallback.sections || {}), ...sections },
        formattedSections: Object.keys(formattedSections).length ? formattedSections : fallback.formattedSections,
        companyIntro: "",
        companyIntroData,
        confidence: "0.9",
        engine: "deepseek"
      });
    } catch (error) {
      if (modelServiceFailure(error) || context.profileProgress || error?.code === "conflict" || error?.category === "storage") throw error;
      if (context.signal?.aborted && isAbortError(error)) throw error;
      await safeObserve(() => audit.record("model.deepseek.progressive_fallback", {
        actor: "系统",
        file: material.title,
        reason: error.message
      }), logger, "progressive fallback audit failed", { file: material.title });
      context.reportProgress?.({
        stage: "ai-analysis",
        stageIndex: 2,
        message: `逐字段生成失败，回退为整稿结构化「${material.title || "未命名资料"}」。`,
        detail: error.message
      });
      return null;
    }
  }

  return { analyzeCompanyFieldsProgressively };
}

function hasCompletedField(name, fields, { sections, formattedSections, summary, companyIntroData }) {
  if (name === "basicInfo") return Object.keys(companyIntroData.basicInfo || {}).length > 0;
  if (fields.some(field => field.name === name && field.kind === "summary")) return Boolean(summary);
  return Boolean(sections[name] || formattedSections[name]);
}

async function generateBasicInfo({
  title,
  material,
  context,
  config,
  apiKey,
  modelInput,
  sourcePriorityText,
  buildSystemPrompt,
  appendAuditEvent,
  isAbortError,
  audit,
  callCompanyBasicInfoModel,
  sections,
  formattedSections,
  companyIntroData,
  summary,
  traceUsCompanySectionState,
  logger
}) {
  try {
    const basicInfo = await callCompanyBasicInfoModel({ title, material, context, config, apiKey, modelInput, sourcePriorityText, buildSystemPrompt });
    if (!basicInfo || !Object.keys(basicInfo).length) return { companyIntroData, generatedCount: 0 };
    const nextCompanyIntroData = { basicInfo };
    const basicInfoData = buildBasicInfoSectionData(nextCompanyIntroData, { title });
    if (basicInfoData) formattedSections[BASIC_INFO_SECTION] = basicInfoData;
    await safeObserve(() => traceUsCompanySectionState("basic-info-generated", {
      title,
      summary,
      sections,
      companyIntroData: nextCompanyIntroData,
      formattedSections,
      appendAuditEvent
    }), logger, "basic info trace failed", { title });
    const detail = Object.entries(basicInfo).map(([key, value]) => `${key}：${value}`).join("；");
    context.reportProgress?.({
      stage: "field-update",
      stageIndex: 2,
      entryTitle: title,
      fieldKind: "companyIntroData",
      field: "公司基本信息",
      before: "",
      after: Object.entries(basicInfo).map(([key, value]) => `${key}：${value}`).join("\n"),
      status: "changed",
      message: "AI 已生成「公司基本信息」。",
      detail: detail.slice(0, 180)
    });
    return { companyIntroData: nextCompanyIntroData, generatedCount: 1 };
  } catch (error) {
    if (context.signal?.aborted && isAbortError(error)) throw error;
    if (modelServiceFailure(error)) throw error;
    await safeObserve(() => audit.record("model.deepseek.basic_info_fallback", {
      actor: "系统",
      file: material.title,
      reason: error.message
    }), logger, "basic info fallback audit failed", { file: material.title });
    context.reportProgress?.({
      stage: "field-update",
      stageIndex: 2,
      entryTitle: title,
      fieldKind: "companyIntroData",
      field: "公司基本信息",
      before: "",
      after: "",
      status: "failed",
      message: "「公司基本信息」生成失败，继续处理其他字段。",
      detail: error.message
    });
    return { companyIntroData, generatedCount: 0 };
  }
}

function traceGeneratedField({
  title,
  field,
  applied,
  summary,
  sections,
  companyIntroData,
  formattedSections,
  appendAuditEvent,
  context,
  traceUsCompanySectionState,
  logger
}) {
  const fieldStatus = classifyCompanyFieldResultStatus(applied);
  void safeObserve(() => traceUsCompanySectionState("field-generated", {
    title,
    field: field.name,
    fieldStatus,
    summary,
    sections,
    companyIntroData,
    formattedSections,
    appendAuditEvent
  }), logger, "field trace failed", { title, field: field.name });
  context.reportProgress?.({
    stage: "field-update",
    stageIndex: 2,
    entryTitle: title,
    fieldKind: field.kind,
    field: field.name,
    fieldStatus,
    before: "",
    after: applied.finalValue,
    status: applied.finalValue ? "changed" : "unchanged",
    message: fieldStatus === "kept_existing"
      ? `「${field.name}」保留旧值，避免质量回退。`
      : (applied.finalValue ? `AI 已生成「${field.name}」。` : `AI 未找到「${field.name}」的可确认信息。`),
    detail: applied.finalValue ? applied.finalValue.slice(0, 180) : "无可确认信息"
  });
}

async function generateFields({ grouped, generateCompanyFieldsByGroup, generateCompanyFieldsOneByOne, ...params }) {
  if (grouped) return generateCompanyFieldsByGroup(params);
  return generateCompanyFieldsOneByOne(params);
}

async function recordProgressiveSuccess({
  audit,
  material,
  config,
  title,
  summary,
  sections,
  companyIntroData,
  formattedSections,
  appendAuditEvent,
  generatedCount,
  traceUsCompanySectionState,
  logger
}) {
  await safeObserve(() => audit.record("model.deepseek.progressive_success", {
    actor: "DeepSeek",
    file: material.title,
    model: config.model,
    fields: generatedCount
  }), logger, "progressive success audit failed", { file: material.title });
  await safeObserve(() => traceUsCompanySectionState("progressive-final", {
    title,
    summary,
    sections,
    companyIntroData,
    formattedSections,
    appendAuditEvent
  }), logger, "progressive final trace failed", { title });
}

async function safeObserve(operation, logger, message, detail = {}) {
  try {
    return await operation();
  } catch (error) {
    logger.error(message, {
      ...detail,
      error: error?.message || String(error)
    });
    return null;
  }
}

module.exports = { createProfileProgressiveAnalysisService };
