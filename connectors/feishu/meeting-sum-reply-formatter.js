"use strict";

function formatMeetingSumCompletionReply(report = {}, delivery = {}) {
  const companyName = report.companyName || "目标公司";
  const summary = (report.sections?.snapshot || [])
    .map((item) => String(item?.text || "").trim())
    .filter(Boolean)
    .slice(0, 5);
  const status = report.status === "needs_review"
    ? "报告已生成；存在需要人工核验的高风险事实，已在报告中保留问题和来源"
    : "报告已完成公开资料核实，并通过自动质量检查";
  return [
    `「${companyName}」公司概要已完成。${delivery.ok ? "完整 PDF 已发送。" : `PDF 发送失败：${delivery.error || "未知错误"}`}`,
    "",
    status,
    ...(summary.length ? ["", ...summary.map((item) => `- ${item}`)] : [])
  ].join("\n");
}

module.exports = { formatMeetingSumCompletionReply };
