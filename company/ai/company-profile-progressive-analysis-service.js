"use strict";
const { observeModelCall } = require("../../ai/public.js");

const {
  BASIC_INFO_SECTION,
  buildBasicInfoSectionData
} = require("../model/company-intro-schema.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  applyCompanyFieldResult,
  classifyCompanyFieldResultStatus
} = require("./company-profile-field-result-service.js");
const {
  normalizeTargetSections,
  progressiveCompanyFields
} = require("./company-profile-prompt-service.js");
const {
  markUnverifiedCompanyFallback
} = require("./company-analysis-fallback-policy.js");

function createCompanyProfileProgressiveAnalysisService({
  getRuntimeEnvValue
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
    const targetSections = context.restrictAnalysisToTargetFields === true
      ? normalizeTargetSections(context.analysisTargetSections || context.targetFields)
      : [];
    const fields = progressiveCompanyFields({ targetSections });
    const targeted = targetSections.length > 0;
    const sections = {};
    const formattedSections = {};
    let companyIntroData = {};
    let summary = "";
    let generatedCount = 0;
    let generationState = { status: "complete", timeoutFailures: 0, open: false };
    const clearedSections = new Set();
    try {
      if (!fields.length) throw new Error("定点生成没有可支持的目标字段");
      if (!targeted) {
        const basicInfoGenerated = await generateBasicInfo({
          title,
          material,
          context,
          config,
          apiKey,
          modelInput,
          sourcePriorityText,
          buildSystemPrompt,
          isAbortError,
          audit,
          callCompanyBasicInfoModel,
          formattedSections,
          companyIntroData
        });
        companyIntroData = basicInfoGenerated.companyIntroData;
        generatedCount += basicInfoGenerated.generatedCount;
      }
      const handleFieldResult = async ({ field, result }) => {
        const applied = applyCompanyFieldResult({ field, result, fallback, sections, formattedSections, currentSummary: summary });
        summary = applied.summary;
        if (applied.finalValue) generatedCount += 1;
        if (applied.clearedExisting && field.kind === "section") clearedSections.add(field.name);
        await reportFieldProgress({ title, field, applied, context });
      };
      await generateFields({
        grouped: getRuntimeEnvValue("DEEPSEEK_PROGRESSIVE_GROUPS") !== "0",
        generateCompanyFieldsByGroup,
        generateCompanyFieldsOneByOne,
        fields,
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
        onGenerationState: (state) => { generationState = state; }
      });
      if (!generatedCount && !clearedSections.size) throw new Error("逐字段生成未返回有效字段");
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.deepseek.progressive_success", {
        actor: "DeepSeek",
        file: material.title,
        model: config.model,
        fields: generatedCount,
        clearedFields: clearedSections.size,
        clearedSections: Array.from(clearedSections),
        targetSections
      }));
      return normalizeResult({
        ...fallback,
        type: "公司",
        title,
        summary: summary || fallback.summary,
        sections: { ...(fallback.sections || {}), ...sections },
        formattedSections: {
          ...(fallback.formattedSections || {}),
          ...formattedSections
        },
        clearedSections: Array.from(clearedSections),
        generationState: targeted
          ? mergeGenerationState(fallback.generationState, generationState)
          : generationState,
        companyIntro: targeted ? (fallback.companyIntro || "") : "",
        companyIntroData: targeted
          ? { ...(fallback.companyIntroData || {}), ...companyIntroData }
          : companyIntroData,
        confidence: "0.9",
        engine: "deepseek"
      });
    } catch (error) {
      if (context.signal?.aborted && isAbortError(error)) throw error;
      await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.deepseek.progressive_fallback", {
        actor: "系统",
        file: material.title,
        reason: error.message
      }));
      if (targeted) {
        await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.deepseek.targeted_fallback", {
          actor: "系统",
          file: material.title,
          targetSections,
          generationState,
          reason: error.message
        }));
      }
      await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
        stage: "ai-analysis",
        stageIndex: 2,
        message: targeted
          ? `定点字段生成未返回可用结果，保留「${material.title || "未命名资料"}」现有内容。`
          : `逐字段生成失败，回退为整稿结构化「${material.title || "未命名资料"}」。`,
        detail: error.message
      }));
      return targeted
        ? normalizeResult(markUnverifiedCompanyFallback({
            ...fallback,
            generationState: mergeGenerationState(fallback.generationState, generationState)
          }, "targeted_model_request_failed"))
        : null;
    }
  }

  return { analyzeCompanyFieldsProgressively };
}

function mergeGenerationState(previous = {}, current = {}) {
  const status = mergeGenerationStatus(previous.status, current.status);
  return {
    ...previous,
    ...current,
    timeoutFailures: Number(previous.timeoutFailures || 0) + Number(current.timeoutFailures || 0),
    consecutiveTimeouts: Math.max(
      Number(previous.consecutiveTimeouts || 0),
      Number(current.consecutiveTimeouts || 0)
    ),
    open: previous.open === true || current.open === true,
    budgetExceeded: previous.budgetExceeded === true || current.budgetExceeded === true,
    status
  };
}

function mergeGenerationStatus(previous = "", current = "") {
  const rank = { complete: 0, degraded: 1, incomplete: 2 };
  const previousStatus = Object.hasOwn(rank, previous) ? previous : "complete";
  const currentStatus = Object.hasOwn(rank, current) ? current : "complete";
  return rank[previousStatus] >= rank[currentStatus] ? previousStatus : currentStatus;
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
  isAbortError,
  audit,
  callCompanyBasicInfoModel,
  formattedSections,
  companyIntroData
}) {
  try {
    const basicInfo = await callCompanyBasicInfoModel({ title, material, context, config, apiKey, modelInput, sourcePriorityText, buildSystemPrompt });
    if (!basicInfo || !Object.keys(basicInfo).length) return { companyIntroData, generatedCount: 0 };
    const nextCompanyIntroData = { basicInfo };
    const basicInfoData = buildBasicInfoSectionData(nextCompanyIntroData, { title });
    if (basicInfoData) formattedSections[BASIC_INFO_SECTION] = basicInfoData;
    const detail = Object.entries(basicInfo).map(([key, value]) => `${key}：${value}`).join("；");
    await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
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
    }));
    return { companyIntroData: nextCompanyIntroData, generatedCount: 1 };
  } catch (error) {
    if (context.signal?.aborted && isAbortError(error)) throw error;
    await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.deepseek.basic_info_fallback", { actor: "系统", file: material.title, reason: error.message }));
    await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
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
    }));
    return { companyIntroData, generatedCount: 0 };
  }
}

async function reportFieldProgress({ title, field, applied, context }) {
  const fieldStatus = classifyCompanyFieldResultStatus(applied);
  const structuredRecovery = applied.fieldRecovery?.kind === "structured_financing_radar_candidate";
  await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
    stage: "field-update",
    stageIndex: 2,
    entryTitle: title,
    fieldKind: field.kind,
    field: field.name,
    fieldStatus,
    before: "",
    after: applied.finalValue,
    status: applied.finalValue ? "changed" : "unchanged",
    message: structuredRecovery
      ? `已用雷达结构化融资数据恢复「${field.name}」。`
      : fieldStatus === "kept_existing"
      ? `「${field.name}」保留旧值，避免质量回退。`
      : (applied.finalValue ? `AI 已生成「${field.name}」。` : `AI 未找到「${field.name}」的可确认信息。`),
    detail: applied.finalValue
      ? applied.finalValue.slice(0, 180)
      : (applied.fieldValidation?.reason || "无可确认信息")
  }));
}

async function generateFields({ grouped, generateCompanyFieldsByGroup, generateCompanyFieldsOneByOne, ...params }) {
  if (grouped) return generateCompanyFieldsByGroup(params);
  return generateCompanyFieldsOneByOne(params);
}

module.exports = {
  createCompanyProfileProgressiveAnalysisService,
  mergeGenerationState
};
