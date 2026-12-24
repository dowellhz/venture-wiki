"use strict";

function buildLocalLegalAnswer({ question = "", hits = [], citations = [] } = {}) {
  const issue = summarizeLegalIssue({ question, hits });
  const analysis = buildLocalAnalysis({ hits, citations });
  return [
    "## 结论",
    "",
    `初步判断：${issue}`,
    "",
    "## 依据",
    "",
    "主要依据如下：",
    "",
    ...citations.map((citation) => `- ${citation.id} ${formatCitationHeading(citation)}：${citation.quote}`),
    "",
    "## 分析",
    "",
    analysis,
    "",
    "## 注意事项",
    "",
    "上述意见仅基于当前已上传并检索命中的材料。若交易结构、投资主体、目标公司业务、控制关系或适用法域存在其他事实，还需要结合完整文件进一步判断。"
  ].join("\n\n");
}

function buildLocalAnalysis({ hits = [], citations = [] } = {}) {
  const text = hits.map((hit) => `${hit.sectionNumber || ""} ${hit.sectionTitle || ""} ${hit.text || ""}`).join(" ");
  const points = [];
  if (/prohibited transaction/i.test(text)) points.push("材料涉及 prohibited transaction，需要先判断交易是否落入禁止性交易范围。");
  if (/notifiable/i.test(text)) points.push("材料涉及 notifiable transaction，需要判断是否触发通知义务以及通知时间。");
  if (/covered transaction/i.test(text)) points.push("材料多次出现 covered transaction，应结合交易类型、投资权益和控制因素判断适用条件。");
  if (/covered foreign person|country of concern/i.test(text)) points.push("材料涉及 covered foreign person 或 country of concern，需要核对目标公司所在地、控制关系及业务活动。");
  if (/artificial intelligence|ai system/i.test(text)) points.push("材料涉及人工智能或 AI system，需要进一步核对目标公司的具体产品、技术能力和用途。");
  if (/u\.s\. person|united states person/i.test(text)) points.push("材料涉及 U.S. person，需要确认投资主体及其控制实体是否属于规则覆盖对象。");
  if (!points.length && citations.length) points.push("检索命中的条款可以作为初步依据，但还需要结合完整上下文确认适用条件、例外和定义条款。");
  if (!points.length) return "当前命中材料不足以展开进一步分析。";
  return points.map((point, index) => `${index + 1}. ${point}`).join("\n");
}

function summarizeLegalIssue({ question = "", hits = [] } = {}) {
  const text = hits.map((hit) => `${hit.text || ""} ${hit.quote || ""}`).join(" ").toLowerCase();
  const terms = [];
  if (/prohibited transaction/.test(text)) terms.push("是否构成 prohibited transaction");
  if (/notifiable/.test(text)) terms.push("是否构成 notifiable transaction");
  if (/covered transaction/.test(text)) terms.push("是否属于 covered transaction");
  if (/covered foreign person|country of concern/.test(text)) terms.push("投资标的是否涉及 country of concern 或 covered foreign person");
  if (/artificial intelligence|ai system/.test(text)) terms.push("目标业务是否涉及 artificial intelligence / AI system");
  if (/u\.s\. person|united states person/.test(text)) terms.push("投资主体是否属于 U.S. person");
  if (terms.length) return `该问题需要重点审查${dedupe(terms).join("、")}。以下为当前材料中能够支持该判断的条款依据。`;
  const cleanQuestion = String(question || "").replace(/[？?]\s*$/, "");
  return cleanQuestion
    ? `就“${cleanQuestion}”这一问题，当前材料只能支持以下初步分析，仍需结合交易结构和目标公司业务进一步判断。`
    : "当前材料只能支持以下初步分析，仍需结合完整交易背景进一步判断。";
}

function formatCitationHeading(citation = {}) {
  const section = [citation.sectionNumber, citation.sectionTitle].filter(Boolean).join(" ");
  return section ? `（${section}）` : "";
}

function dedupe(items = []) {
  return Array.from(new Set(items));
}

module.exports = {
  buildLocalLegalAnswer,
  summarizeLegalIssue
};
