"use strict";

function createWikiBaseTextNormalizer({
  stripExternalCitationNumbers = (value) => value
} = {}) {
  function stripSourceMetadata(text) {
    return stripExternalCitationNumbers(String(text || ""))
      .replace(/(?:^|\n|\s)来源\s*\d+\s*[:：]\s*/gi, " ")
      .replace(/(?:^|\n|\s)来源\s*[A-Z]?\d+(?:[-_][A-Z0-9]+)*\s*[:：]\s*/gi, " ")
      .replace(/(?:^|\n|\s)来源[^。\n；;]{0,80}当前正文快照/gi, " ")
      .replace(/(?:^|\n|\s)来源类型[:：][^。\n；;]{0,80}/gi, " ")
      .replace(/(?:^|\n|\s)第[一二三四五六七八九十\d]+优先级[:：][^。\n；;]{0,120}/gi, " ")
      .replace(/(?:^|\n|\s)来源编号[:：][^。\n；;]{0,80}/gi, " ")
      .replace(/(?:^|\n|\s)当前文件未解析到正文[。；;]?/gi, " ")
      .replace(/(?:^|\n|\s)以下为系统按\s*Wiki\s*栏目[^。\n；;]{0,160}[。；;]?/gi, " ")
      .replace(/(?:^|\n|\s)生成或更新\s*sections\s*时[^。\n；;]{0,160}[。；;]?/gi, " ")
      .replace(/(?:^|\n|\s)#{1,6}\s*Wiki\s*栏目预摘录\/?[^\n。；;]{0,80}/gi, " ")
      .replace(/(?:^|\n|\s)Wiki\s*栏目预摘录\/?[^\n。；;]{0,80}/gi, " ")
      .replace(/(?:^|\n|\s)有证据的栏目不得写[“"]?无证据[”"]?[。；;]?/gi, " ")
      .replace(/(?:^|\n|\s)【[^】]{1,30}】可确认信息[，,]?\s*需补充材料或人工核验[。；;]?/gi, " ")
      .replace(/(?:^|\n|\s)以下为系统从长篇招股说明书\/申报稿中预抽取的关键证据[^。\n；;]{0,160}[。；;]?/gi, " ")
      .replace(/(?:^|\n)\s*来源(?:地址)?[:：]\s*(?:browser-local|pasted|feishu-file|company-only|entry-only):\/\/[^\n；;，。]*/gi, "\n")
      .replace(/(?:^|\n)\s*来源[^。\n]{0,80}(?:browser-local|pasted|feishu-file|company-only|entry-only):\/\/[^\n；;，。]*/gi, "\n")
      .replace(/(?:^|\n)[ \t]*(?:URL|网址|网页|链接|来源地址)[:：][ \t]*[^\n]*/gi, "\n")
      .replace(/来源[:：]\s*https?:\/\/\S+/gi, "")
      .replace(/网页[:：]\s*https?:\/\/\S+/gi, "")
      .replace(/来源\s*S\d+[:：][^\n]*/gi, "")
      .replace(/解析文本[:：]/g, "")
      .replace(/搜索摘要[:：]/g, "")
      .replace(/摘要[:：]/g, "")
      .replace(/https?:\/\/[^\s，。；、)）]+/gi, "")
      .replace(/标题[:：]\s*/g, "")
      .replace(/正文[:：]\s*/g, "")
      .replace(/(?:^|\s)t=\d{3,}\b/g, " ")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/[ \t]+\n/g, "\n")
      .trim();
  }

  function stripDocumentHeaderNoise(text) {
    return String(text || "")
      .replace(/【\s*(?:第一|第二|第三)优先级[:：][^】]{0,80}】/g, " ")
      .replace(/---\s*来源分组[:：][^-]{0,120}---/g, " ")
      .replace(/(?:^|\s)#{0,6}\s*Page\s+\d+\s+(?:[A-Z]{2,12}\s+)?(?:For\s+Final\s+Vote\s+)?Confidential\s*&\s*Privileged\s+\d+\s*(?:\[[^\]]+\]|[A-Za-z][A-Za-z\s/&-]{0,60})?/gi, " ")
      .replace(/(?:^|\n)\s*#{0,6}\s*Page\s+\d+\s*$/gim, "\n")
      .replace(/(?:^|\n)\s*(?:For Final Vote|Confidential\s*&\s*Privileged)\s*$/gim, "\n")
      .replace(/\bFor\s+Final\s+Vote\s+Confidential\s*&\s*Privileged\b/gi, " ")
      .replace(/\[(?:Company\s+Profile|Market|Product|Business\s+Operation\s+Update|Deal\s+Summary)]/gi, " ")
      .replace(/保密信息[，,]\s*仅供[^\s，,。；;！？]{1,30}使[用⽤]/g, " ")
      .replace(/\bShanghai\s+Chipanalog\s+Microelectronics\s+Co\.,?\s*Ltd\.?/gi, " ")
      .replace(/^[^。！？!?\n]{0,160}\bInvestment\s+Memo\b\s*/i, " ")
      .replace(/^\s*\.?(?:docx?|pdf|pptx?|xlsx?|rtf|odt|html?)\b\s*/i, " ")
      .replace(/\b(?:Investment\s+Memo|Round\s+Investment\s+Memo|Memo)\b/gi, " ")
      .replace(/\bDate\s*[:：]?\s*[A-Za-z]+\s+\d{1,2}\s*(?:st|nd|rd|th)?\s*,?\s*\d{4}\b/gi, " ")
      .replace(/\bBy\s*[:：]\s*[A-Za-z][A-Za-z\s._-]{0,60}\b/gi, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function isDocumentHeaderLine(value) {
    const line = String(value || "").trim();
    return /【\s*(?:第一|第二|第三)优先级[:：]/.test(line) ||
      /^---\s*来源分组[:：]/.test(line) ||
      /^#{0,6}\s*Page\s+\d+\s*$/i.test(line) ||
      /^#{0,6}\s*Page\s+\d+\s+(?:[A-Z]{2,12}\s+)?(?:For\s+Final\s+Vote|Confidential\s*&\s*Privileged)\b/i.test(line) ||
      /^\[(?:Company\s+Profile|Market|Product|Business\s+Operation\s+Update|Deal\s+Summary)]$/i.test(line) ||
      /^(For Final Vote|Confidential\s*&\s*Privileged)$/i.test(line) ||
      /保密信息[，,]\s*仅供[^\s，,。；;！？]{1,30}使[用⽤]/.test(line) ||
      /\b(?:Investment\s+Memo|Round\s+Investment\s+Memo)\b/i.test(line) ||
      /^(Date|By|Author|Prepared by|文件名|来源分组)[:：]/i.test(line) ||
      /\bDate\s*[:：]\s*[A-Za-z]+\s+\d{1,2}/i.test(line) ||
      /\bBy\s*[:：]\s*[A-Za-z][A-Za-z\s._-]{0,60}$/i.test(line);
  }

  function normalizeWikiText(text, options = {}) {
    let normalized = decodeHtmlEntitiesDeep(textToPlainString(text))
      .replace(/\\([_+\-.])/g, "$1")
      .replace(/\\n/g, "\n")
      .replace(/\r\n?/g, "\n")
      .replace(/<\s*br\s*\/?\s*>/gi, "\n")
      .replace(/<\/\s*p\s*>/gi, "\n\n")
      .replace(/<\s*p[^>]*>/gi, "")
      .replace(/(^|\n)\s*(?:w\d+:)?[A-Za-z][\w:-]*="[^"]*"(?:\s+(?:w\d+:)?[\w:-]+="[^"]*")*\s*>/g, "$1")
      .replace(/!\[[^\]]*]\([^)]+\)/g, "")
      .replace(/\[[^\]]*]\(\s*https?:\/\/internal-api-drive-stream[^)]*\)/gi, "")
      .replace(/\s+>>>\s*/g, "\n")
      .replace(/\s+>>\s*/g, "\n")
      .replace(/\s+>\s*/g, "\n")
      .replace(/([。！？!?；;])\s*-\s+/g, "$1\n- ")
      .replace(/\s+-\s+(?=\*\*[\u4e00-\u9fa5A-Za-z0-9]|[\u4e00-\u9fa5]{2,}|[A-Z][A-Za-z]{2,})/g, "\n- ")
      .replace(/\s+-\s+\*\*/g, "\n- **");
    normalized = stripNoiseTokens(normalized)
      .replace(/[ \t]+/g, " ")
      .replace(/\n[ \t]+/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (options.singleLine) return normalized.replace(/\s*\n+\s*/g, " ");
    if (!options.keepParagraphs) return normalized;
    return normalized;
  }

  function stripInternalSourcePriorityNotes(text) {
    return String(text || "")
      .replace(/【\s*(?:第一|第二|第三)优先级[:：][^】]{0,120}】/g, " ")
      .replace(/[-—]{2,}\s*来源分组[:：][\s\S]{0,180}?[-—]{2,}/g, " ")
      .replace(/[A-Za-z0-9\u4e00-\u9fa5（）()·_-]{1,60}[:：]\s*(?=资料优先级规则[:：])/g, " ")
      .replace(/资料优先级规则[:：]\s*用户上传文件是主来源[；;]\s*互联网公开资料只用于补充上传材料缺失的信息。\s*若二者存在冲突，优先采用上传文件，并把互联网差异作为待人工核验线索。?/g, " ")
      .replace(/资料优先级规则[:：]\s*当前没有上传文件正文，互联网公开资料是主来源[；;]\s*未抓取到正文的搜索摘要只能作为待人工核验线索。?/g, " ")
      .replace(/资料优先级规则[:：][^。！？!?；;\n]{0,260}[。！？!?；;]?/g, " ")
      .replace(/来源优先级[:：][^。！？!?；;\n]{0,260}[。！？!?；;]?/g, " ")
      .replace(/[A-Za-z0-9\u4e00-\u9fa5（）()·_-]{1,60}[:：]\s*(?=(?:tanpnow|tapnow)\s*会议纪要)/gi, " ")
      .replace(/(?:tanpnow|tapnow)\s*会议纪要\s*/gi, " ")
      .replace(/音频围绕[^。！？!?；;\n]{0,180}?展开讨论[，,]?\s*/g, " ")
      .replace(/涉及产品功能、市场定位、竞争态势、团队组织等多方面内容[，,]?\s*/g, " ")
      .replace(/为公司的未来发展提供了方向和决策依据[，,]?\s*内容如下[:：]?\s*/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function textToPlainString(value) {
    if (value == null) return "";
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(textToPlainString).filter(Boolean).join("\n");
    if (typeof value === "object") {
      return Object.values(value).map(textToPlainString).filter(Boolean).join("\n");
    }
    return String(value);
  }

  function decodeHtmlEntitiesDeep(text) {
    let value = String(text || "");
    for (let index = 0; index < 3; index += 1) {
      const next = decodeHtmlEntityText(value);
      if (next === value) break;
      value = next;
    }
    return value;
  }

  function decodeHtmlEntityText(value) {
    return String(value)
      .replace(/&nbsp;/g, " ")
      .replace(/&emsp;/g, " ")
      .replace(/&ensp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&#39;/g, "'");
  }

  function stripNoiseTokens(text) {
    return String(text || "")
      .replace(/\b(?:code|token|state|session|auth|access_token|refresh_token)=[A-Za-z0-9._~+/=-]{24,}\)?/gi, " ")
      .replace(/\b[A-Za-z0-9+/]{80,}={0,2}\b/g, " ")
      .replace(/[?&](?:code|token|state|session|auth|access_token|refresh_token)=[^\\s)]+/gi, " ");
  }

  return {
    stripSourceMetadata,
    stripDocumentHeaderNoise,
    isDocumentHeaderLine,
    normalizeWikiText,
    stripInternalSourcePriorityNotes,
    textToPlainString,
    decodeHtmlEntitiesDeep,
    decodeHtmlEntityText,
    stripNoiseTokens
  };
}

module.exports = {
  createWikiBaseTextNormalizer
};
