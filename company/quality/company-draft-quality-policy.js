"use strict";

const { validateCompanyIntroData } = require("../model/company-intro-schema.js");
const { inspectCompanyQuality } = require("./company-quality-audit-service.js");
const {
  collectCompanyEvidenceFindings,
  requiresCompanyReview
} = require("./company-quality-gate-service.js");
const { computeCompanyCompletenessScore } = require("./company-quality-score-service.js");
const {
  buildFinancingSectionData,
  hasValidFinancingData
} = require("../formatting/company-financing-data-service.js");
const { stripAnyCitations } = require("../../text/public.js");

const COMPANY_DRAFT_QUALITY_POLICY_VERSION = "company-draft-quality-v1";

function createCompanyDraftQualityPolicy() {
  function inspectDraft({ draft = {}, sources = [], profile = "" } = {}) {
    const findings = [];
    collectCompanyDraftFindings(draft, findings, { profile });
    findings.push(...inspectCompanyQuality(draft, { sources, profile }).findings);
    findings.push(...collectCompanyEvidenceFindings(draft, { profile }));
    return {
      policyVersion: COMPANY_DRAFT_QUALITY_POLICY_VERSION,
      findings,
      requiresReview: requiresCompanyReview(findings),
      completeness: isRadarQualityProfile(profile)
        ? computeCompanyCompletenessScore({ draft, sources })
        : null
    };
  }
  return Object.freeze({ policyVersion: COMPANY_DRAFT_QUALITY_POLICY_VERSION, inspectDraft });
}

function collectCompanyDraftFindings(draft, findings, options = {}) {
  const profile = String(options.profile || "").trim();
  const radarProfile = isRadarQualityProfile(profile);
  if (profile === "financing_radar" && !hasPublishedFinancingEvent(draft)) {
    findings.push(finding("error", "financing_radar_financing_missing", "融资雷达条目缺少融资事件", "本轮融资和融资历史均没有有效融资事件；保留草稿并定点恢复融资字段。"));
  }
  if (draft.generationState?.status === "incomplete") {
    findings.push(finding(
      radarProfile ? "warn" : "error",
      radarProfile ? "company_generation_degraded" : "company_generation_incomplete",
      radarProfile ? "部分公司字段因模型熔断降级生成" : "公司字段生成未完整结束",
      radarProfile ? "已有正文继续接受事实质量门，不整条重跑。" : "草稿已保留，需自动重试或定点补全后发布。"
    ));
  } else if (draft.generationState?.status === "degraded") {
    findings.push(finding("warn", "company_generation_degraded", "部分公司字段已降级生成", "已有字段和来源继续接受结构化质量审计。"));
  }
  const intro = String(draft.companyIntro || draft.sections?.公司简介 || "");
  if (stripNoise(intro).length < (radarProfile ? 80 : 180)) {
    findings.push(finding("warn", "thin_company_intro", "公司介绍偏短", "公司介绍缺少足够的基本信息、团队、产品、商业模式或融资股东内容。"));
  }
  if (isSourceDumpCompanyIntro(intro)) {
    findings.push(finding("error", "company_intro_source_dump", "公司介绍疑似来源拼接", "需要按公司模板定点重建，当前草稿继续保留。"));
  }
  for (const item of validateCompanyIntroData(draft.companyIntroData || intro).findings) {
    const severity = radarProfile && item.category === "company_intro_missing_one_line" ? "warn" : item.severity;
    findings.push(finding(severity, item.category, item.title, "公司介绍结构化字段不足，需按单项事实补齐。"));
  }
  const introLines = intro.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (/^(?:\d+[.、]\s*)?一句话简介\s*[:：]/.test(introLines[0] || "")) {
    findings.push(finding("warn", "company_intro_label_prefix", "公司介绍标题混入正文", "应只保留正文内容。"));
  }
  const inlineHeadings = intro.match(/\d+[.、]\s*[\u4e00-\u9fa5A-Za-z /]+[:：]/g) || [];
  const hasLineHeadings = introLines.filter((line) => /^\d+[.、]\s*[\u4e00-\u9fa5A-Za-z /]+$/.test(line)).length >= 2;
  if (inlineHeadings.length >= 4 && !hasLineHeadings) {
    findings.push(finding("warn", "company_intro_inline_headings", "公司介绍排版过密", "多个模板小节应拆成自然分段。"));
  }
  const ceo = String(draft.sections?.CEO || "");
  if (ceo && !radarProfile && !hasCeoStructure(ceo)) {
    findings.push(finding("warn", "thin_ceo_profile", "CEO 信息结构不足", "缺失事实保持为空，不得编造。"));
  }
  const financing = String(draft.sections?.融资历史 || "");
  if (financing && /轮/.test(financing) && financing.split(/\n+/).filter((line) => /轮/.test(line)).length < 2 && /(?:\d{4}年.*轮.*\d{4}年.*轮|A轮.*B轮|B轮.*C轮)/.test(financing)) {
    findings.push(finding("warn", "financing_history_compact", "融资历史未逐行整理", "融资历史应一轮一行展示。"));
  }
}

function hasPublishedFinancingEvent(draft = {}) {
  return ["本轮融资", "融资历史"].some((section) => hasValidFinancingData(buildFinancingSectionData(
    draft.sections?.[section] || "",
    draft.formattedSections?.[section],
    { section }
  ), { section }));
}

function hasCeoStructure(text) {
  const value = String(text || "");
  const hasName = /[\u4e00-\u9fa5]{2,4}[，,、\s]*(?:创始人|CEO|首席执行官|董事长|总经理)/.test(value)
    || /(?:创始人|CEO|首席执行官|董事长|总经理)[\u4e00-\u9fa5]{2,4}/.test(value);
  const hasEducation = /(本科|硕士|博士|毕业|大学|学院|MBA|PhD|Master|Bachelor)/i.test(value);
  const hasCareer = /(曾任|任职|负责|履历|工作|加入|创办|联合创始|经历|前[\u4e00-\u9fa5A-Za-z0-9·\s]{2,40}(?:副总裁|总裁|总监|主管|负责人|科学家|工程师|经理|合伙人|教授|研究员))/i.test(value);
  return hasName && (hasEducation || hasCareer);
}

function isSourceDumpCompanyIntro(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  const sourceMarkers = (value.match(/\[来源\s*\d+[^\]]*\]/g) || []).length;
  const templateSignals = (value.match(/\d{1,2}\.\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
  return /官网升级维护公告|系统升级中|投资者关系邮箱|业务联络邮箱/.test(value)
    || /受让[^。；\n]{0,80}老股|Key\s*Terms|主要条款|反稀释|优先清算权|优先认购权|老股权利/.test(value)
    || (sourceMarkers >= 2 && templateSignals < 2 && /(记者|报道|财经APP|递表|港交所|新浪|21世纪经济报道|36氪|腾讯新闻|凤凰网)/.test(value));
}

function stripNoise(text) {
  return stripAnyCitations(text).replace(/\s+/g, "");
}

function isRadarQualityProfile(profile = "") {
  return ["financing_radar", "us_company_radar"].includes(String(profile || "").trim());
}

function finding(severity, category, title, message) {
  return { severity, category, title, message };
}

module.exports = {
  COMPANY_DRAFT_QUALITY_POLICY_VERSION,
  createCompanyDraftQualityPolicy,
  hasCeoStructure,
  isSourceDumpCompanyIntro
};
