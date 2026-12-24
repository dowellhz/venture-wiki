"use strict";

const { meetingPurposeLabel } = require("../../meeting-prep/meeting-prep-contract.js");

function formatMeetingPrepCompletionReply(brief = {}, delivery = {}) {
  const subjectName = brief.companyName || brief.subjectName || "研究对象";
  const summary = brief.sections?.executiveSummary;
  const summaryText = typeof summary === "string"
    ? summary.slice(0, 800)
    : "完整研究结果、建议问题与参考来源已整理。";
  if (!delivery.ok) {
    return `「${subjectName}」会前研究已完成，但 PDF 发送失败：${delivery.error || "未知错误"}\n\n${summaryText}`;
  }
  return `「${subjectName}」会前研究已完成，完整 PDF 报告已发送。\n\n${summaryText}`;
}

function formatMeetingPrepReply(brief = {}) {
  const sections = brief.sections || {};
  const questions = sections.questions || {};
  const lines = [
    `【${brief.companyName || brief.subjectName || "研究对象"}会前研究】`,
    `研究目的：${meetingPurposeLabel(brief.purpose)}  ·  版本：v${brief.version || 1}`,
    "",
    "一、核心速览",
    formatValue(sections.executiveSummary),
    "",
    "二、公司情况",
    formatValue(sections.company),
    "",
    "三、创始人与核心团队",
    formatValue(sections.leadership),
    "",
    "四、行业情况",
    formatValue(sections.industry),
    "",
    "五、论文与技术研究",
    formatValue(sections.papers),
    "",
    "六、近期动态",
    formatValue(sections.recentDevelopments),
    "",
    "七、关键判断与未知项",
    formatValue(sections.keyJudgments),
    "",
    "八、建议提问",
    ...formatQuestions(questions),
    "",
    "九、来源",
    ...formatSources(sections.sources)
  ];
  return lines.join("\n").slice(0, 28000);
}

function formatValue(value) {
  if (!value || Array.isArray(value) && !value.length) return "暂无可靠资料，建议会中核实。";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function formatQuestions(questions = {}) {
  const rows = [
    ...(questions.mustAsk || []).map((item) => `必须问：${item}`),
    ...(questions.explore || []).map((item) => `深入问：${item}`),
    ...(questions.optional || []).map((item) => `可选问：${item}`)
  ];
  return rows.length ? rows : ["暂无自动问题。"];
}

function formatSources(sources = []) {
  const rows = (Array.isArray(sources) ? sources : []).slice(0, 20)
    .map((source, index) => `${index + 1}. ${source.title || source.publisher || "来源"}${source.url ? `\n${source.url}` : ""}`);
  return rows.length ? rows : ["暂无可展示来源。"];
}

module.exports = {
  formatMeetingPrepCompletionReply,
  formatMeetingPrepReply
};
