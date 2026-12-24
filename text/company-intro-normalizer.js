"use strict";

const {
  companyIntroModuleIndex
} = require("../normalizers/company-intro-rules.js");
const { createCompanyIntroFactNormalizer } = require("./company-intro-fact-normalizer.js");

function buildCompanyIntro(title, type, summary) {
  const cleanSummary = String(summary || "").trim();
  if (type !== "公司") return cleanSummary || "当前资料已入库，待人工补充介绍。";
  if (cleanSummary && !cleanSummary.includes("暂无可用信息")) return cleanSummary;
  return `${title}的公司介绍暂无可确认内容，需补充材料或人工核验。`;
}

function createCompanyIntroNormalizer({
  intakeRules,
  cleanPublicPageText,
  stripInternalSourcePriorityNotes,
  stripSourceMetadata,
  stripDocumentHeaderNoise,
  isDocumentHeaderLine,
  normalizeWikiText,
  matchSourceCitations,
  formatFinalWikiText,
  dedupeSentences,
  cleanText
} = {}) {
  const factNormalizer = createCompanyIntroFactNormalizer({
    noEvidenceText: intakeRules.noEvidenceText, dedupeSentences, matchSourceCitations,
    splitIntroSentences, normalizeCompanyIntroLine, isCompanyIntroNoiseLine, buildIntroParagraphs
  });
  const {
    sortCompanyIntroFields, isCompanyIntroTemplateHeading, normalizeCompanyIntroTemplateHeading,
    normalizeCompanyIntroTemplateField, isMissingIntroField, buildCompanyIntroFromSourceFacts,
    isSourceDumpCompanyIntro, isTransactionTermsIntro, isCompanyIntroFact, escapeRegExp
  } = factNormalizer;
  function ensureDetailedCompanyIntro(intro, text, title, type, summary) {
    const cleanIntro = normalizeCompanyIntroText(intro, title);
    const cleaned = stripInternalSourcePriorityNotes(cleanText(text))
      .replace(/^上传资料正文：/gm, "")
      .replace(/^互联网公开资料：/gm, "")
      .replace(/^互联网搜索线索：/gm, "")
      .trim();
    if (cleaned.includes("仅获得搜索 URL/摘要") || cleaned.includes("没有抓取到可直接引用的网页正文")) {
      return cleanIntro || intakeRules.noPublicEvidenceText;
    }
    if (type !== "公司") return cleanIntro || buildCompanyIntro(title, type, summary);
    const introLooksLikeSourceDump = isSourceDumpCompanyIntro(intro) || isSourceDumpCompanyIntro(cleanIntro);
    if ((introLooksLikeSourceDump && cleaned.length >= 80) || (cleaned.length >= 220 && cleanIntro.length < Math.min(900, cleaned.length * 0.45))) {
      const introFromSource = buildCompanyIntroFromSourceFacts(cleaned, title) ||
        normalizeCompanyIntroText(cleaned.slice(0, intakeRules.maxCompanyIntroFromSource), title);
      if (introFromSource) return introFromSource;
    }
    return cleanIntro || buildCompanyIntro(title, type, summary);
  }

  function normalizeCompanyIntroText(text, title = "") {
    const normalized = expandInlineCompanyIntroTemplate(
      cleanPublicPageText(stripInternalSourcePriorityNotes(stripSourceMetadata(normalizeWikiText(text, { keepParagraphs: true }))))
    );
    if (!normalized) return "";
    const lines = normalized
      .split(/\n+/)
      .map((line) => normalizeCompanyIntroLine(line, title))
      .filter(Boolean)
      .filter((line) => !isCompanyIntroNoiseLine(line));
    const sentences = splitIntroSentences(lines.join(" "))
      .map((sentence) => normalizeCompanyIntroLine(sentence, title))
      .filter(Boolean)
      .filter((sentence) => !isCompanyIntroNoiseLine(sentence));
    if (!sentences.length) return "";
    const textBlocks = preserveStructuredCompanyIntro(lines);
    if (textBlocks) return textBlocks;
    return formatFinalWikiText(buildIntroParagraphs(dedupeSentences(sentences)).join("\n\n"), { maxParagraphLength: 420 });
  }

  function summarizeCompanyIntroSection(text) {
    const introSummary = extractOneLineIntro(text);
    const value = (introSummary || String(text || "")).replace(/\s*\n+\s*/g, "\n\n").trim();
    return value;
  }

  function extractOneLineIntro(text) {
    const lines = String(text || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    for (let index = 0; index < lines.length; index += 1) {
      const inline = lines[index].match(/^1\.\s*一句话简介[:：]\s*(.+)$/);
      if (inline?.[1]) return inline[1].trim();
      if (/^1\.\s*一句话简介$/.test(lines[index])) {
        const next = lines[index + 1] || "";
        return next.replace(/^一句话简介[:：]\s*/, "").trim();
      }
    }
    return "";
  }

  function normalizeCompanyIntroLine(line, title = "") {
    return stripCompressedMarkdownTableText(stripDocumentHeaderNoise(stripSourceMetadata(String(line || ""))))
      .replace(/^#{1,6}\s*/, "")
      .replace(/^[-*]\s*/, "")
      .replace(/^>\s*/, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/\*+/g, "")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)]\(([^)]+)\)/g, "$1")
      .replace(/\[\]\(\)/g, "")
      .replace(/\b搜索]\(\)\s*/g, "")
      .replace(/更多信息[:：]\s*/g, "")
      .replace(/^\d{2}:\d{2}\s*/, "")
      .replace(new RegExp(`^${escapeRegExp(title)}[：:：]\\s*`), "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function stripCompressedMarkdownTableText(line) {
    const value = String(line || "");
    if (!looksLikeCompressedMarkdownTable(value)) return value;
    const afterEmptyCell = value.match(/\|\s*\|\s*(.+)$/)?.[1] || "";
    const afterReference = value.match(/参考资料[:：]?\s*\|?\s*\|+\s*(.+)$/)?.[1] || "";
    const kept = (afterReference || afterEmptyCell)
      .replace(/^(技术研发|核心成员|商业与产品|发展历程|基本信息)\s*/g, "")
      .trim();
    return kept || "";
  }

  function looksLikeCompressedMarkdownTable(line) {
    const value = String(line || "");
    const pipeCount = (value.match(/\|/g) || []).length;
    if (pipeCount < 6) return false;
    return /(序号|项目成员|核心成员|职位|年份|营收|净利润|增幅|参考资料)/.test(value);
  }

  function isCompanyIntroNoiseLine(line) {
    return !line ||
      isDocumentHeaderLine(line) ||
      /我们建议.*投资|投资完成后.*持有|核心条款|主要条款|Key\s*Terms|优先清算权|回购权|本轮融资背景/.test(line) ||
      /受让[^。；\n]{0,80}老股|反稀释|优先认购权|老股权利|客户分布见附录|外资占比|外资比率|购买老股|可转债|投前估值|投后估值|De-?VIE|VIE|JV|清算权|回购权/i.test(line) ||
      /^image\b/i.test(line) ||
      /^!\[[^\]]*]\([^)]+\)$/.test(line) ||
      /^\|?[-:|\s]{6,}\|?$/.test(line) ||
      looksLikeCompressedMarkdownTable(line) ||
      /^数据来源[:：]/.test(line) ||
      /官网升级维护公告|系统升级中|投资者关系邮箱|业务联络邮箱|感谢您的理解与支持/.test(line) ||
      /资料优先级规则|用户上传文件是主来源|互联网公开资料只用于补充|当前没有上传文件正文/.test(line) ||
      /会议纪要\s*音频围绕|音频围绕[^。！？!?；;\n]{0,160}展开讨论|为公司的未来发展提供了方向和决策依据/.test(line) ||
      /^录音主题[:：]/.test(line) ||
      /^录音时间[:：]/.test(line) ||
      /^上传时间[:：]/.test(line) ||
      /^智能纪要由 AI 生成/.test(line) ||
      /^总结$/.test(line) ||
      /^公司介绍$/.test(line) ||
      /^产品介绍与优势$/.test(line) ||
      /^技术与市场相关讨论$/.test(line) ||
      /^技术层面$/.test(line) ||
      /^市场层面$/.test(line) ||
      /^>$/.test(line) ||
      /^https?:\/\//.test(line) ||
      /^\[\d{2}:\d{2}]/.test(line);
  }

  function splitIntroSentences(text) {
    return String(text || "").match(/[^。！？!?；;]+[。！？!?；;]?/g) || [];
  }

  function buildIntroParagraphs(sentences) {
    const paragraphs = [];
    let current = "";
    for (const sentence of sentences) {
      const next = `${current}${sentence}`.trim();
      if (current && next.length > 420) {
        paragraphs.push(current.trim());
        current = sentence;
      } else {
        current = next;
      }
    }
    if (current.trim()) paragraphs.push(current.trim());
    return paragraphs;
  }

  function preserveStructuredCompanyIntro(lines) {
    if (!Array.isArray(lines) || !lines.some((line) => isCompanyIntroTemplateHeading(line))) return "";
    const blocks = [];
    let current = null;
    for (const line of lines) {
      if (isCompanyIntroTemplateHeading(line)) {
        if (current && current.fields.length) blocks.push(current);
        current = { heading: normalizeCompanyIntroTemplateHeading(line), fields: [] };
        continue;
      }
      if (!current || isMissingIntroField(line)) continue;
      const normalized = /[:：]/.test(line)
        ? normalizeCompanyIntroTemplateField(line, current.heading)
        : line;
      if (normalized) current.fields.push(normalized);
    }
    if (current && current.fields.length) blocks.push(current);
    if (!blocks.length) return "";
    return sortCompanyIntroBlocks(blocks)
      .map((block) => [block.heading, ...sortCompanyIntroFields(block.heading, dedupeSentences(block.fields))].join("\n"))
      .join("\n\n");
  }

  function expandInlineCompanyIntroTemplate(text) {
    const headings = "一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东";
    return String(text || "")
      .replace(new RegExp(`([。！？!?；;）)])(?=\\d{1,2}\\.\\s*(?:${headings})[:：]?)`, "g"), "$1\n")
      .replace(new RegExp(`\\s+(?=\\d{1,2}\\.\\s*(?:${headings})[:：]?)`, "g"), "\n")
      .replace(new RegExp(`(^|\\n)(\\d{1,2}\\.\\s*(${headings}))(?:[:：]|[ \\t]+)\\s*`, "g"), "$1$2\n$3：");
  }

  function sortCompanyIntroBlocks(blocks) {
    return mergeCompanyIntroBlocks(blocks).sort((a, b) => {
      const aIndex = companyIntroModuleIndex(a.heading);
      const bIndex = companyIntroModuleIndex(b.heading);
      return aIndex - bIndex;
    }).map((block) => ({
      ...block,
      heading: normalizeCompanyIntroTemplateHeading(block.heading)
    }));
  }

  function mergeCompanyIntroBlocks(blocks) {
    const byHeading = new Map();
    for (const block of blocks || []) {
      const heading = normalizeCompanyIntroTemplateHeading(block.heading);
      if (!heading) continue;
      const previous = byHeading.get(heading);
      if (!previous) {
        byHeading.set(heading, { heading, fields: [...(block.fields || [])] });
        continue;
      }
      previous.fields.push(...(block.fields || []));
    }
    return Array.from(byHeading.values()).map((block) => ({
      ...block,
      fields: dedupeSentences(block.fields || [])
    }));
  }

  return {
    buildCompanyIntro,
    ensureDetailedCompanyIntro,
    normalizeCompanyIntroText,
    isSourceDumpCompanyIntro,
    summarizeCompanyIntroSection,
    normalizeCompanyIntroLine,
    isCompanyIntroNoiseLine,
    splitIntroSentences,
    buildIntroParagraphs,
    preserveStructuredCompanyIntro,
    sortCompanyIntroBlocks,
    sortCompanyIntroFields,
    isCompanyIntroTemplateHeading,
    normalizeCompanyIntroTemplateField,
    isMissingIntroField,
    buildCompanyIntroFromSourceFacts,
    isCompanyIntroFact,
    isTransactionTermsIntro,
    escapeRegExp
  };
}

module.exports = {
  createCompanyIntroNormalizer
};
