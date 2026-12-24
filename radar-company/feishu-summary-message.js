const { cleanCell } = require("./auto-ingest-utils.js");
const { stripMissingInfoText } = require("../shared/no-evidence-text.js");

function buildFeishuSummaryMessage(candidate = {}, ingestResult = {}, entry = null) {
  const title = entry?.title || ingestResult.entryTitle || candidate.companyName;
  return [
    `融资雷达摘要：${title}`,
    "",
    cleanCell(entry?.summary || candidate.summary || "暂无摘要"),
    "",
    candidate.round || candidate.amount || candidate.investors ? "【融资】" : "",
    formatKeyValue("轮次", candidate.round),
    formatKeyValue("金额", candidate.amount),
    formatKeyValue("投资方", candidate.investors),
    candidate.sourceUrl ? `来源：${candidate.sourceUrl}` : ""
  ].filter(Boolean).join("\n").slice(0, 1800);
}

function formatKeyValue(key, value) {
  const text = compactText(value, 240);
  return text ? `${key}：${text}` : "";
}

function compactText(value, maxLength = 300) {
  const text = stripMissingInfoText(cleanCell(value));
  if (!text) return "";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

module.exports = {
  buildFeishuSummaryMessage,
  compactText,
  formatKeyValue
};
