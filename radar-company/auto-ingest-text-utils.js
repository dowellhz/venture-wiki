"use strict";

const { normalizeCompactCompanyName } = require("../shared/company-name-normalizer.js");

function buildCandidateIngestText(candidate) {
  const sourceText = stripRadarNoEvidenceNotes(candidate.sourceText);
  return [
    buildIngestLine("公司名称", candidate.companyName),
    buildIngestLine("融资日期", candidate.financingDate),
    buildIngestLine("融资轮次", candidate.round),
    buildIngestLine("融资金额", candidate.amount),
    buildIngestLine("投资方", candidate.investors),
    buildIngestLine("所属行业", candidate.industry),
    buildIngestLine("新闻摘要", candidate.summary),
    buildIngestLine("来源链接", candidate.sourceUrl),
    buildIngestLine("来源标题", candidate.sourceTitle),
    sourceText ? `来源新闻正文：\n${sourceText}` : ""
  ].filter(Boolean).join("\n");
}

function buildCandidatePublicPages(candidate = {}) {
  const url = cleanCell(candidate.sourceUrl);
  if (!/^https?:\/\//i.test(url)) return [];
  const title = cleanCell(candidate.sourceTitle) || `${cleanCell(candidate.companyName) || "融资雷达"} 融资事件`;
  const rawText = buildCandidateIngestText(candidate);
  return [{
    title,
    url,
    rawText,
    searchSummary: cleanCell(candidate.summary)
  }];
}

function inspectCandidateSubjectConsistency(candidate = {}) {
  const companyName = cleanCell(candidate.companyName);
  if (!companyName) return { ok: true };
  const subject = extractLikelyDefinitionSubject([
    candidate.summary,
    candidate.sourceText
  ].map(cleanCell).filter(Boolean).join("\n"));
  if (!subject || isLikelySameCompanyName(companyName, subject) || hasVerifiedSubjectAlias(candidate, subject)) {
    return { ok: true, subject: subject || "" };
  }
  return {
    ok: false,
    subject,
    reason: `融资雷达候选主体不一致：候选公司「${companyName}」与新闻主体「${subject}」不一致，请人工核验。`
  };
}

function hasVerifiedSubjectAlias(candidate = {}, subject = "") {
  const resolution = candidate.identityResolution;
  const evidence = resolution?.evidence;
  const hosts = new Set((evidence || []).map((item) => cleanCell(item?.host).toLowerCase()).filter(Boolean));
  if (
    candidate.identityResolutionStatus !== "verified"
    || resolution?.method !== "explicit-alias-pair"
    || !isLikelySameCompanyName(resolution?.subject, subject)
    || hosts.size < 2
  ) return false;
  const aliases = Array.isArray(candidate.aliases || candidate.companyAliases)
    ? candidate.aliases || candidate.companyAliases
    : [];
  return aliases.some((alias) => isLikelySameCompanyName(alias, subject));
}

function assertCandidateSubjectConsistency(candidate = {}) {
  const result = inspectCandidateSubjectConsistency(candidate);
  if (!result.ok) throw new Error(result.reason);
  return result;
}

function buildIngestLine(label, value) {
  const text = cleanCell(value);
  if (!text || isEmptyDisclosureText(text)) return "";
  return `${label}：${text}`;
}

function stripRadarNoEvidenceNotes(value = "") {
  return cleanCell(value)
    .replace(/公司名称：[^。；;\n]{0,80}系统已找到候选\s*URL[^。]*。?/g, "")
    .replace(/系统已找到候选\s*URL[^。]*。?/g, "")
    .replace(/未获得可直接引用的网页正文[^。]*。?/g, "")
    .replace(/请只生成待补充的条目框架[^。]*。?/g, "")
    .replace(/以下是搜索引擎返回的标题、URL\s*和摘要片段，仅作为待核验线索。?\s*可以用于生成待更新内容，但不得当作已发布事实；?\s*发布更新前需要人工打开\s*URL\s*核验或补充可解析材料。?/g, "")
    .replace(/仅作为待核验线索。?/g, "")
    .replace(/不得当作已发布事实。?/g, "")
    .replace(/发布更新前需要人工打开\s*URL\s*核验或补充可解析材料。?/g, "")
    .trim();
}

function isEmptyDisclosureText(value = "") {
  return /^(?:未披露|未透露|未知|暂无|无|-|—|N\/A|NA)$/i.test(cleanCell(value));
}

function normalizeCompanyName(value) {
  return normalizeCompactCompanyName(value);
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function extractLikelyDefinitionSubject(value = "") {
  const text = cleanCell(value).replace(/(?:新闻摘要|来源新闻正文|来源标题)[:：]\s*/g, "");
  if (!text) return "";
  const definitionPattern = /(?:^|[。！？；;.!?\n]\s*)([A-Za-z0-9][A-Za-z0-9 ._\-]{1,48}|[\u4e00-\u9fa5A-Za-z0-9][\u4e00-\u9fa5A-Za-z0-9·._\-（）()]{1,32})\s*(?:是|为)(?:一家|一个|国内|全球|领先|新一代|专业|由|面向|提供|专注|聚焦|从事|致力|基于|快手旗下)/u;
  const match = text.match(definitionPattern);
  return cleanExtractedSubject(match?.[1] || "");
}

function cleanExtractedSubject(value = "") {
  return cleanCell(value)
    .replace(/^(?:近日|日前|今日|本月|上月|据悉|消息称)[，,、\s]*/u, "")
    .replace(/[，,、：:；;。.!?]+$/u, "")
    .trim();
}

function isLikelySameCompanyName(left, right) {
  const a = normalizeCompanyName(left);
  const b = normalizeCompanyName(right);
  if (!a || !b) return true;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const leftTokens = nameTokens(left);
  const rightTokens = nameTokens(right);
  return leftTokens.some((token) => token.length >= 3 && rightTokens.includes(token));
}

function nameTokens(value = "") {
  return cleanCell(value)
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
}

module.exports = {
  assertCandidateSubjectConsistency,
  buildCandidatePublicPages,
  buildCandidateIngestText,
  cleanCell,
  inspectCandidateSubjectConsistency,
  isEmptyDisclosureText,
  normalizeCompanyName,
  stripRadarNoEvidenceNotes
};
