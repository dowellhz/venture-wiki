"use strict";

function createWikiFactTextNormalizer({
  intakeRules = {},
  stripSourceMetadata,
  stripDocumentHeaderNoise,
  stripInternalSourcePriorityNotes,
  normalizeWikiText,
  cleanPublicPageText,
  isCompanyIntroNoiseLine,
  isDocumentHeaderLine
} = {}) {
  function extractSectionsFromText(type, text) {
    const rules = intakeRules.sectionRules?.[type] || (type === "公司" ? intakeRules.companySections : null);
    if (!rules) return {};
    const sentences = splitFactSentences(text);
    const result = {};
    for (const [section, rule] of Object.entries(rules)) {
      const hits = sentences.filter((sentence) => matchSectionRule(sentence, rule));
      if (hits.length) result[section] = dedupeSentences(hits).join(" ");
    }
    return result;
  }

  function splitFactSentences(text) {
    const normalized = stripInternalSourcePriorityNotes(cleanText(text))
      .replace(/^上传资料正文：/gm, "")
      .replace(/^互联网公开资料：/gm, "")
      .replace(/^互联网搜索线索：/gm, "")
      .trim();
    return (normalized.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [normalized])
      .map((item) => normalizeFactSentence(item))
      .filter((item) => item.length >= 8 && !item.includes("当前来源未找到") && !isMetadataSentence(item));
  }

  function matchSectionRule(sentence, rule) {
    const lower = sentence.toLowerCase();
    const includes = rule.include.some((keyword) => lower.includes(keyword.toLowerCase()));
    if (!includes) return false;
    return !rule.exclude.some((keyword) => lower.includes(keyword.toLowerCase()));
  }

  function normalizeFactSentence(value) {
    return stripDocumentHeaderNoise(normalizeWikiText(value, { singleLine: true }))
      .replace(/^#+\s*/, "")
      .replace(/^[-*]\s*/, "")
      .replace(/^>\s*/, "")
      .replace(/\*\*/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function isMetadataSentence(value) {
    return isDocumentHeaderLine(value) ||
      /资料优先级规则|用户上传文件是主来源|互联网公开资料只用于补充|当前没有上传文件正文/.test(value) ||
      /Wiki\s*栏目预摘录|有证据的栏目不得写无证据|预抽取的关键证据|【[^】]{1,30}】可确认信息[，,]?\s*需补充材料或人工核验/.test(value) ||
      /会议纪要\s*音频围绕|音频围绕[^。！？!?；;\n]{0,160}展开讨论|为公司的未来发展提供了方向和决策依据/.test(value) ||
      /^(录音主题|上传时间|录音时间|智能纪要|会议纪要|总结|#)/.test(value) ||
      /^tanpnow\s*会议纪要/i.test(value);
  }

  function dedupeSentences(sentences) {
    const seen = new Set();
    return sentences.filter((sentence) => {
      const key = sentence.replace(/\s+/g, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function summarize(text) {
    const normalized = stripSourceMetadata(stripDocumentHeaderNoise(stripInternalSourcePriorityNotes(normalizeWikiText(text, { singleLine: true }))))
      .replace(/\bimage\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!normalized) return "系统已记录该资料的元数据，正文解析服务接入后可生成完整摘要。";
    return normalized.slice(0, 126) + (normalized.length > 126 ? "..." : "");
  }

  function cleanText(text) {
    const normalized = cleanPublicPageText(stripDocumentHeaderNoise(stripInternalSourcePriorityNotes(normalizeWikiText(text, { keepParagraphs: true }))))
      .split(/\n+/)
      .map((line) => normalizeFactSentence(line))
      .filter(Boolean)
      .filter((line) => !isMetadataSentence(line))
      .filter((line) => !isCompanyIntroNoiseLine(line))
      .join("\n\n");
    if (!normalized) return "当前文件未解析到正文。";
    return normalized.slice(0, intakeRules.maxCleanedTextLength);
  }

  return {
    extractSectionsFromText,
    splitFactSentences,
    matchSectionRule,
    normalizeFactSentence,
    isMetadataSentence,
    dedupeSentences,
    summarize,
    cleanText
  };
}

module.exports = {
  createWikiFactTextNormalizer
};
