const { companyAliasCandidates, matchCompanyAlias, normalizeCompanyLookupName, selectCompanyMatch } = require("../shared-company/company-alias-utils.js");

function resolveQuestionCompanyEntry(state, question, conversationHistory = []) {
  const entries = (state.entries || []).filter((entry) => entry.status === "已发布" && entry.type === "公司");
  if (!entries.length) return null;
  const historyText = normalizeConversationHistory(conversationHistory)
    .slice(-6)
    .map((item) => item.text)
    .join(" ");
  const currentText = String(question || "");
  const combinedText = [currentText, historyText].filter(Boolean).join(" ");
  const normalizedCurrent = normalizeCompanyLookupName(currentText);
  const normalizedCombined = normalizeCompanyLookupName(combinedText);
  const matches = [];
  for (const entry of entries) {
    const aliases = companyAliasCandidates(entry)
      .map((alias) => ({
        raw: alias,
        normalized: normalizeCompanyLookupName(alias)
      }))
      .filter((alias) => alias.normalized && alias.normalized.length >= 2);
    for (const alias of aliases) {
      const inCurrent = normalizedCurrent.includes(alias.normalized);
      const inHistory = !inCurrent && normalizedCombined.includes(alias.normalized);
      if (!inCurrent && !inHistory) continue;
      matches.push({
        record: entry,
        score: alias.normalized.length + (entry.title === alias.raw ? 8 : 0) + (inCurrent ? 20 : 0)
      });
    }
  }
  return selectCompanyMatch(matches).record;
}

function resolveDirectCompanyLookup(state, question) {
  const text = String(question || "").trim();
  const lookupText = extractCompanyProfileLookupText(text);
  if (!lookupText) return null;
  const normalizedQuestion = normalizeCompanyLookupName(lookupText);
  const entries = (state.entries || []).filter((entry) => entry.status === "已发布" && entry.type === "公司");
  return normalizedQuestion.length >= 2 ? matchCompanyAlias(entries, lookupText).record : null;
}

function extractCompanyProfileLookupText(text) {
  const value = String(text || "").trim();
  if (!value || /[\n\r?？]/.test(value)) return "";
  if (isPlainCompanyLookupText(value)) return value;
  if (!looksLikeCompanyProfileRequest(value)) return "";
  const stripped = value
    .replace(/^(?:请|帮我|麻烦|给我|我想看|我想了解|想看|想了解|查看|查询|看一下|看下|介绍一下|说一下)\s*/, "")
    .replace(/(?:的)?(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*$/i, "")
    .replace(/^(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*/, "")
    .replace(/^(?:公司|企业)\s*[:：]\s*/, "")
    .trim();
  return isPlainCompanyLookupText(stripped) ? stripped : "";
}

function isPlainCompanyLookupText(text) {
  const value = String(text || "").trim();
  if (!value || value.length < 2 || value.length > 80) return false;
  if (/[\n\r?？]/.test(value)) return false;
  if (/^(?:公司|企业|条目|入库)\s*[:：\s]/.test(value) || /^#公司\b/.test(value)) return false;
  if (/^(?:CEO|CTO|CFO|COO|创始人|融资|股东|客户|竞品|风险|收入|营收|估值|官网|地址)$/i.test(value)) return false;
  if (/(?:谁|什么|怎么|如何|多少|哪些|哪|是否|有没有|吗|呢|列出|介绍|查询|问一下|查一下|股东|融资|客户|CEO|营收|收入|估值|风险|竞品|产品|业务)/i.test(value)) return false;
  return true;
}

function looksLikeCompanyProfileRequest(text) {
  const value = String(text || "").trim();
  return /(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*$/i.test(value)
    || /^(?:详细介绍|完整介绍|完整资料|全部资料|公司资料|公司材料|完整信息|详细信息|详情|档案|完整档案|公司档案)\s*/i.test(value);
}

function buildEntrySourceCitations(state, entry) {
  return (entry.sourceIds || []).slice(0, 5).map((sourceId, index) => {
    const source = (state.sources || []).find((item) => item.id === sourceId);
    return {
      id: `Q${index + 1}`,
      title: entry.title,
      sourceId,
      sourceTitle: source?.title || sourceId
    };
  });
}

function normalizeConversationHistory(value) {
  const raw = Array.isArray(value) ? value : [];
  return raw
    .map((item) => ({
      role: item?.role === "assistant" ? "assistant" : "user",
      text: String(item?.text || item?.content || "").trim()
    }))
    .filter((item) => item.text)
    .slice(-20);
}

module.exports = {
  resolveQuestionCompanyEntry,
  resolveDirectCompanyLookup,
  extractCompanyProfileLookupText,
  isPlainCompanyLookupText,
  looksLikeCompanyProfileRequest,
  buildEntrySourceCitations
};
