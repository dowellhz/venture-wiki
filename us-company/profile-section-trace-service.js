"use strict";

const { US_COMPANY_TRACE_SECTION_KEYS } = require("./profile-prompt-service.js");

function createProfileSectionTraceService({
  getRuntimeEnvValue,
  createAuditRecorder
}) {
  async function traceUsCompanySectionState(stage, {
    title = "",
    field = "",
    fieldStatus = "",
    summary = "",
    sections = {},
    companyIntroData = {},
    formattedSections = {},
    appendAuditEvent = async () => {}
  } = {}) {
    if (getRuntimeEnvValue("WIKI_INGEST_SECTION_TRACE") !== "1") return;
    const normalizedTitle = String(title || "").trim();
    const titleFilter = String(getRuntimeEnvValue("WIKI_INGEST_SECTION_TRACE_TITLE") || "").trim();
    if (titleFilter && !normalizedTitle.includes(titleFilter)) return;
    const audit = createAuditRecorder(appendAuditEvent);
    await audit.record("us_company.section_trace", {
      actor: "US company profile",
      stage,
      title: normalizedTitle,
      field,
      fieldStatus,
      type: "公司",
      summaryPreview: String(summary || "").trim().slice(0, 180),
      companyIntroData: summarizeUsCompanyIntroData(companyIntroData),
      formattedSections: summarizeFormattedSections(formattedSections),
      sections: summarizeUsCompanyTraceSections(sections)
    });
  }

  async function reportCompanyFieldFailure({ appendAuditEvent, context, title, material, field, error }) {
    const audit = createAuditRecorder(appendAuditEvent);
    const fieldStatus = classifyCompanyFieldFailureStatus(error);
    await audit.record("model.deepseek.field_fallback", {
      actor: "系统",
      file: material.title,
      field: field.name,
      fieldStatus,
      reason: error.message
    });
    context.reportProgress?.({
      stage: "field-update",
      stageIndex: 2,
      entryTitle: title,
      fieldKind: field.kind,
      field: field.name,
      fieldStatus,
      before: "",
      after: "",
      status: "failed",
      message: `「${field.name}」生成失败，继续处理其他字段。`,
      detail: error.message
    });
  }

  return { reportCompanyFieldFailure, traceUsCompanySectionState };
}

function classifyCompanyFieldResultStatus(applied = {}) {
  if (applied.preservedExisting) return "kept_existing";
  if (String(applied.finalValue || "").trim()) return "done";
  return "failed_no_evidence";
}

function classifyCompanyFieldFailureStatus(error) {
  return /timeout|aborted|abort/i.test(String(error?.message || error || ""))
    ? "failed_timeout"
    : "failed_error";
}

function summarizeUsCompanyIntroData(companyIntroData = {}) {
  const basicInfo = companyIntroData?.basicInfo || {};
  return {
    hasData: Boolean(companyIntroData && Object.keys(companyIntroData || {}).length),
    basicInfo: {
      companyName: basicInfo.公司名称 || basicInfo.companyName || "",
      ceo: basicInfo.CEO || basicInfo.ceo || "",
      founded: basicInfo.成立时间 || basicInfo.founded || "",
      website: basicInfo["官网 / 产品链接"] || basicInfo.website || ""
    }
  };
}

function summarizeFormattedSections(formattedSections = {}) {
  return Object.fromEntries(Object.entries(formattedSections || {}).map(([key, value]) => [key, {
    kind: value?.kind || "",
    hasData: Boolean(value && typeof value === "object" && Object.keys(value).length)
  }]));
}

function summarizeUsCompanyTraceSections(sections = {}) {
  const result = {};
  for (const key of US_COMPANY_TRACE_SECTION_KEYS) {
    const text = String(sections?.[key] || "").trim();
    result[key] = {
      text: Boolean(text),
      missing: Boolean(text && isTraceMissingInfo(text)),
      length: text.length,
      preview: text.slice(0, 120)
    };
  }
  return result;
}

function isTraceMissingInfo(value = "") {
  return /当前来源未找到|需补充材料|人工核验|暂无|无证据|未披露|未找到相关可确认信息|未提供|不详|未知/i.test(String(value || ""));
}

module.exports = {
  classifyCompanyFieldFailureStatus,
  classifyCompanyFieldResultStatus,
  createProfileSectionTraceService,
  summarizeFormattedSections,
  summarizeUsCompanyIntroData,
  summarizeUsCompanyTraceSections
};
