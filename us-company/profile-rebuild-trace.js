"use strict";


async function traceRebuiltUsCompanySectionState(stage, company = {}, options = {}) {
  if (options.readRuntimeEnv?.("WIKI_INGEST_SECTION_TRACE") !== "1") return;
  const appendAuditEvent = options.appendAuditEvent;
  if (typeof appendAuditEvent !== "function") return;
  const title = String(company.title || company.nameEn || company.companyName || "").trim();
  const titleFilter = String(options.readRuntimeEnv?.("WIKI_INGEST_SECTION_TRACE_TITLE") || "").trim();
  if (titleFilter && !title.includes(titleFilter)) return;
  await appendAuditEvent("us_company.section_trace", {
    actor: "US company profile rebuild",
    stage,
    title,
    type: "公司",
    summaryPreview: String(company.summary || "").trim().slice(0, 180),
    companyIntroData: summarizeRebuiltUsCompanyIntroData(company.companyIntroData),
    formattedSections: summarizeRebuiltFormattedSections(company.formattedSections),
    sections: summarizeRebuiltUsCompanySections(company.sections)
  });
}

function summarizeRebuiltUsCompanyIntroData(companyIntroData = {}) {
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

function summarizeRebuiltFormattedSections(formattedSections = {}) {
  return Object.fromEntries(Object.entries(formattedSections || {}).map(([key, value]) => [key, {
    kind: value?.kind || "",
    hasData: Boolean(value && typeof value === "object" && Object.keys(value).length)
  }]));
}

function summarizeRebuiltUsCompanySections(sections = {}) {
  const keys = [
    "公司简介",
    "投资领域",
    "CEO",
    "创始团队",
    "核心业务",
    "商业模式",
    "本轮融资",
    "融资历史",
    "财务与经营数据",
    "风险与问题",
    "观点",
    "公司定位",
    "产品与服务",
    "经营进展"
  ];
  const result = {};
  for (const key of keys) {
    const text = String(sections?.[key] || "").trim();
    result[key] = {
      text: Boolean(text),
      missing: Boolean(text && isRebuiltTraceMissingInfo(text)),
      length: text.length,
      preview: text.slice(0, 120)
    };
  }
  return result;
}

function isRebuiltTraceMissingInfo(value = "") {
  return /当前来源未找到|需补充材料|人工核验|暂无|无证据|未披露|未找到相关可确认信息|未提供|不详|未知/i.test(String(value || ""));
}

module.exports = {
  traceRebuiltUsCompanySectionState
};
