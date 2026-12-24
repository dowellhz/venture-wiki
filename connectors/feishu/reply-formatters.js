const { formatCompanyFullInfo } = require("../../company/model/company-profile-formatter.js");

function buildCompanyIntroReply(entry) {
  const record = entry?.status === "已发布" ? entry : { ...entry, status: entry?.status || "待更新内容" };
  const profile = formatCompanyFullInfo(record, { includeSourceCount: true }) || `【${entry?.title || "公司"}】\n\n该条目暂未保存公司介绍。`;
  return stripMarkdownForFeishu(profile);
}

function formatQaReply(context, result = {}) {
  const titleName = result.engine === "model-fallback" || context.companyName === "Wiki机器人"
    ? "Wiki机器人"
    : context.companyName;
  if (!result.ok) {
    const detail = result.error ? `\n\n原因：${stripMarkdownForFeishu(result.error)}` : "";
    return `【${titleName} · 问答】\n\n当前没有足够内容回答这个问题。可以先发送更具体的问题，或发送「公司：公司名」切换公司；如果资料不足，请在网页端上传文件或重新入库该公司。${detail}`;
  }
  const citations = Array.isArray(result.citations) && result.citations.length
    ? `\n\n引用：${result.citations.map((item) => item.id).filter(Boolean).join(" ")}`
    : "";
  const answer = stripFeishuCitationTags(stripMarkdownForFeishu(result.answer || "")).trim();
  if (!answer) {
    return `【${titleName} · 问答】\n\n当前没有足够内容回答这个问题。可以换一种问法，或在网页端为「${titleName}」补充资料后再问。`;
  }
  return `【${titleName} · 问答】\n\n${answer}${citations}`;
}

function stripMarkdownForFeishu(text) {
  return String(text || "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+\n/g, "\n")
    .trim();
}

function stripFeishuCitationTags(text) {
  return String(text || "")
    .replace(/\s*\[(?:C|S|R)\d+\]/gi, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

module.exports = {
  buildCompanyIntroReply,
  formatQaReply,
  stripMarkdownForFeishu,
  stripFeishuCitationTags
};
