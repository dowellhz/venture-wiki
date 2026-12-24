"use strict";
const { getRuntimeEnvValue } = require("../shared/runtime-config.js");

async function traceApprovalSectionState(stage, {
  draft = {},
  content = null,
  entry = null,
  actor = "",
  appendAuditEvent = async () => {}
} = {}) {
  if (getRuntimeEnvValue("WIKI_INGEST_SECTION_TRACE") !== "1") return;
  const target = entry || content || draft || {};
  if (target.type && target.type !== "公司") return;
  const title = target.title || draft.title || entry?.title || "";
  const titleFilter = String(getRuntimeEnvValue("WIKI_INGEST_SECTION_TRACE_TITLE") || "").trim();
  if (titleFilter && !String(title || "").includes(titleFilter)) return;
  const companyIntroData = target.companyIntroData || draft.companyIntroData || {};
  const basicInfo = companyIntroData?.basicInfo || {};
  const sections = summarizeTraceSections(target.sections || {});
  await appendAuditEvent("ingest.section_trace", {
    stage: `approval-${stage}`,
    actor,
    draftId: draft.id || "",
    entryId: entry?.id || "",
    title,
    type: target.type || draft.type || entry?.type || "",
    summaryPreview: String(target.summary || draft.summary || "").trim().slice(0, 180),
    companyIntroPreview: String(target.companyIntro || draft.companyIntro || "").trim().slice(0, 220),
    companyIntroData: {
      hasData: Boolean(companyIntroData && Object.keys(companyIntroData || {}).length),
      basicInfo: {
        companyName: basicInfo.公司名称 || basicInfo.companyName || "",
        industry: basicInfo.所属行业 || basicInfo.industry || "",
        ceo: basicInfo.CEO || basicInfo.ceo || "",
        founded: basicInfo.成立时间 || basicInfo.foundedYear || ""
      },
      financing: summarizeTraceFinancing(companyIntroData?.financing)
    },
    sections,
    fields: Object.fromEntries(Object.entries(sections).map(([key, value]) => [key, {
      present: Boolean(value.text),
      missing: value.missing,
      preview: value.preview
    }]))
  }).catch(() => {});
}

function summarizeTraceSections(sections = {}) {
  const keys = [
    "公司简介",
    "CEO",
    "创始团队",
    "投资领域",
    "核心业务",
    "商业模式",
    "本轮融资",
    "融资历史",
    "财务与经营数据",
    "行业地位",
    "竞争对手",
    "近期动态",
    "风险与问题",
    "观点",
    "经营进展"
  ];
  const result = {};
  for (const key of keys) {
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

function summarizeTraceFinancing(financing = {}) {
  const rounds = Array.isArray(financing?.rounds) ? financing.rounds : [];
  return {
    hasContent: Boolean(String(financing?.content || "").trim()),
    contentPreview: String(financing?.content || "").trim().slice(0, 120),
    roundCount: rounds.length,
    roundsPreview: rounds.slice(0, 3).map((round) => ({
      date: round?.date || "",
      round: round?.round || "",
      amount: round?.amount || "",
      investors: round?.investors || "",
      valuation: round?.valuation || ""
    }))
  };
}

function isTraceMissingInfo(value) {
  const text = String(value || "").trim();
  if (!text) return true;
  return !text
    .replace(/当前来源未找到(?:(?:与「[^」]+」相关的)|相关)?可确认信息，?需补充材料或人工核验。[。.\s]*/g, " ")
    .replace(/当前来源未找到相关可确认信息[。.\s]*/g, " ")
    .replace(/需补充材料或人工核验[。.\s]*/g, " ")
    .replace(/需人工核验[。.\s]*/g, " ")
    .replace(/暂无(?:相关)?(?:可确认)?信息[。.\s]*/g, " ")
    .trim();
}

module.exports = {
  traceApprovalSectionState
};
