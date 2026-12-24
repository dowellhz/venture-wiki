"use strict";

function selectFinalReportBody(body) {
  const text = String(body || "").trim();
  const matches = Array.from(text.matchAll(/^#{1,6}\s*摘要\s*$/gm));
  if (matches.length <= 1) return text;
  return text.slice(matches[matches.length - 1].index).trim();
}

function normalizeReportForStorage(text, options = {}) {
  return normalizeMarkdownReportLayout(options.selectFinalBody === false ? text : selectFinalReportBody(text));
}

function normalizeReportForRepair(text) {
  return normalizeMarkdownReportLayout(text);
}

function normalizeMarkdownReportLayout(report) {
  return normalizeMathBlocks(normalizeReferenceSection(report));
}

function normalizeMathBlocks(report) {
  return String(report || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]*(\$\$[\s\S]+?\$\$)[ \t]*/g, "\n\n$1\n\n")
    .replace(/[ \t]*(\\\[[\s\S]+?\\\])[ \t]*/g, "\n\n$1\n\n")
    .replace(/\n{3,}/g, "\n\n");
}

function normalizeReferenceSection(report) {
  const lines = String(report || "").replace(/\r\n?/g, "\n").split(/\n/);
  const result = [];
  let inReferenceSection = false;
  let sectionLevel = 0;
  for (const line of lines) {
    const heading = line.trim().match(/^(#{1,6})\s*(.+?)\s*$/);
    if (heading) {
      const level = heading[1].length;
      if (inReferenceSection && level <= sectionLevel) {
        inReferenceSection = false;
        sectionLevel = 0;
      }
      if (!inReferenceSection && isReferenceSectionTitle(heading[2])) {
        inReferenceSection = true;
        sectionLevel = level;
      }
      result.push(line);
      continue;
    }
    if (!inReferenceSection) {
      result.push(line);
      continue;
    }
    result.push(...normalizeReferenceSectionLine(line));
  }
  return result.join("\n");
}

function inspectMarkdownMath(text) {
  const source = String(text || "");
  const issues = [];
  const addIssue = (code, match) => issues.push({
    code,
    index: match.index,
    preview: source.slice(Math.max(0, match.index - 40), match.index + 80)
  });
  for (const match of source.matchAll(/(?<!\\)\$\$[\s\S]+?(?<!\\)\$\$/g)) {
    const before = source.slice(Math.max(0, match.index - 2), match.index);
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 2);
    if (!/\n\n?$/.test(before) || !/^\n\n?/.test(after)) addIssue("math_block_not_standalone", match);
  }
  for (const match of source.matchAll(/\\\[[\s\S]+?\\\]/g)) {
    const before = source.slice(Math.max(0, match.index - 2), match.index);
    const after = source.slice(match.index + match[0].length, match.index + match[0].length + 2);
    if (!/\n\n?$/.test(before) || !/^\n\n?/.test(after)) addIssue("math_block_not_standalone", match);
  }
  for (const match of source.matchAll(/\\(?:theta|frac|mathbb|pi|lambda|bar|cdot|sim|in|left|right)\b/g)) {
    if (!isInsideMathSpan(source, match.index)) addIssue("latex_command_outside_math", match);
  }
  return {
    ok: issues.length === 0,
    issues
  };
}

function normalizeReferenceSectionLine(line) {
  const raw = String(line || "");
  if (!raw.trim()) return [raw];
  const indent = raw.match(/^\s*/)?.[0] || "";
  return splitConcatenatedReferenceItems(raw.trim()).map((item) => indent + normalizeReferenceItemMarker(item));
}

function splitConcatenatedReferenceItems(line) {
  const text = String(line || "").trim();
  const markers = Array.from(text.matchAll(/(?:^|\s)(?:\[\d{1,3}\]|\d{1,3}[.)．、])\s+\S/g));
  if (markers.length < 2) return [text];
  return text
    .replace(/\s+(?=(?:\[\d{1,3}\]|\d{1,3}[.)．、])\s+\S)/g, "\n")
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeReferenceItemMarker(line) {
  return String(line || "")
    .replace(/^[-*+]\s*\[(\d{1,3})\]\s*/, "$1. ")
    .replace(/^[-*+]\s*(\d{1,3})[.)．、]\s*/, "$1. ")
    .replace(/^\[(\d{1,3})\]\s*/, "$1. ")
    .replace(/^(\d{1,3})[)．、]\s*/, "$1. ");
}

function isReferenceSectionTitle(title) {
  return /^(?:参考来源|引用来源|资料来源|待核验参考|待核验来源|待验证参考|待验证来源)$/u.test(String(title || "").trim());
}

function hasReferenceHeading(text) {
  return /^#{1,6}\s*(?:参考来源|引用来源|资料来源)\s*$/m.test(String(text || ""));
}

function hasPendingReferenceHeading(text) {
  return /^#{1,6}\s*(?:待核验参考|待核验来源|待验证参考|待验证来源)\s*$/m.test(String(text || ""));
}

function referenceSectionHasUrl(text) {
  const body = extractHeadingSection(text, /^(?:参考来源|引用来源|资料来源)$/);
  return extractUrlsFromText(body).length > 0;
}

function extractHeadingSection(text, titlePattern) {
  const lines = String(text || "").split(/\n/);
  let collecting = false;
  let collectingLevel = 0;
  const collected = [];
  for (const line of lines) {
    const heading = line.trim().match(/^(#{1,6})\s*(.+?)\s*$/);
    if (heading) {
      const level = heading[1].length;
      if (collecting) {
        if (level <= collectingLevel) break;
        collected.push(line);
        continue;
      }
      collecting = titlePattern.test(heading[2]);
      collectingLevel = collecting ? level : 0;
      continue;
    }
    if (collecting) collected.push(line);
  }
  return collected.join("\n");
}

function appendLinesToHeadingSection(text, titlePattern, lines = []) {
  if (!lines.length) return text;
  const sourceLines = String(text || "").split(/\n/);
  let insertAt = sourceLines.length;
  let collecting = false;
  for (let index = 0; index < sourceLines.length; index += 1) {
    const heading = sourceLines[index].trim().match(/^#{1,6}\s*(.+?)\s*$/);
    if (!heading) continue;
    if (collecting) {
      insertAt = index;
      break;
    }
    collecting = titlePattern.test(heading[1]);
  }
  if (!collecting) return text;
  const nextLines = [...sourceLines];
  nextLines.splice(insertAt, 0, "", ...lines);
  return nextLines.join("\n").trim();
}

function renameHeading(text, titlePattern, nextTitle) {
  return String(text || "").split(/\n/).map((line) => {
    const heading = line.trim().match(/^(#{1,6})\s*(.+?)\s*$/);
    if (!heading || !titlePattern.test(heading[2])) return line;
    return `${heading[1]} ${nextTitle}`;
  }).join("\n");
}

function looksAbruptlyTruncatedReport(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  if (endsInReferenceSection(text)) return false;
  const tail = text.slice(-160).trim();
  const lastLine = tail.split(/\n+/).map((line) => line.trim()).filter(Boolean).at(-1) || "";
  if (!lastLine) return false;
  if (isMarkdownHorizontalRule(lastLine)) return false;
  if (endsInTopLevelReferenceStatus(text, lastLine)) return false;
  if (/[。！？.!?)）\]】”"']$/.test(lastLine) || /^https?:\/\/\S+$/i.test(lastLine)) return false;
  if (/^#{1,6}\s+\S+/.test(lastLine)) return false;
  if (/^\|.*\|$/.test(lastLine) && !/\|[-:\s]+\|/.test(lastLine)) return false;
  if (/^\|/.test(lastLine) && !/\|$/.test(lastLine)) return true;
  if (/^[>*\-\d.、\s]+$/.test(lastLine)) return true;
  if (/[，、：；（(]$/u.test(lastLine)) return true;
  if (/(?:^|\s|[，。；：])(?:对|将|在|为|与|及|和|的|从|向|把|被|由|以|因|则|但|而|或|并|若|如|其|该|这|是)$/u.test(lastLine)) return true;
  if (/^(?:[-*+]|\d+[.)、])\s*\S{0,18}$/u.test(lastLine)) return true;
  return lastLine.length < 18 && !/[。！？.!?)）\]】”"']/u.test(lastLine);
}

function isMarkdownHorizontalRule(line) {
  return /^(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(String(line || "").trim());
}

function endsInReferenceSection(text) {
  const headings = Array.from(String(text || "").matchAll(/^#{1,6}\s*(.+?)\s*$/gm));
  const last = headings.at(-1);
  const lastHeading = String(last?.[1] || "").trim();
  const marker = String(last?.[0] || "").match(/^#{1,6}/)?.[0] || "";
  return marker.length > 1 && isReferenceSectionTitle(lastHeading);
}

function endsInTopLevelReferenceStatus(text, lastLine) {
  const headings = Array.from(String(text || "").matchAll(/^#\s*(.+?)\s*$/gm));
  const lastHeading = String(headings.at(-1)?.[1] || "").trim();
  if (!isReferenceSectionTitle(lastHeading)) return false;
  return /^(?:引用数|被引次数|citation\s*count)\s*[：:]\s*(?:暂未获取|未知|unknown|not\s+available)$/iu.test(lastLine);
}

function extractPendingReferencesFromText(text) {
  const lines = String(text || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const candidates = [];
  for (const line of lines) {
    const cleaned = normalizeReferenceText(line
      .replace(/^#{1,6}\s*/, "")
      .replace(/^[-*+]\s*/, "")
      .replace(/^\d{1,3}[.)、]\s*/, ""));
    if (!cleaned || extractUrlsFromText(cleaned).length) continue;
    if (!isPendingReferenceLine(cleaned)) continue;
    candidates.push({ title: cleaned, searchSummary: "" });
  }
  return candidates;
}

function isPendingReferenceLine(line) {
  const text = String(line || "").trim();
  if (text.length < 8 || text.length > 180) return false;
  return /(报告|论文|白皮书|年报|公告|招股书|研报|数据库|访谈|官网|文档|Report|paper|survey|white\s*paper|annual\s*report|prospectus|filing|database|documentation)/i.test(text);
}

function dedupeReferences(items = []) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const url = cleanSourceUrl(item?.url || "");
    const title = normalizeReferenceText(item?.title || item?.name || item?.searchSummary || item?.rawText || "");
    const key = normalizeSourceKey(url || title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({ ...item, title, url });
  }
  return result;
}

function extractUrlsFromText(text) {
  const matches = String(text || "").match(/https?:\/\/[^\s<>"')\]}，。；、]+/g) || [];
  return matches.map(cleanSourceUrl).filter(Boolean);
}

function cleanSourceUrl(value) {
  return String(value || "")
    .trim()
    .replace(/[)\].,，。；;：:]+$/g, "");
}

function normalizeReferenceText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function normalizeSourceKey(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"].forEach((key) => url.searchParams.delete(key));
    url.hash = "";
    return url.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

function isInsideMathSpan(text, index) {
  const before = String(text || "").slice(0, index);
  const openDisplayDollar = (before.match(/(?<!\\)\$\$/g) || []).length % 2 === 1;
  const openBracket = (before.match(/\\\[/g) || []).length > (before.match(/\\\]/g) || []).length;
  const singleDollarCount = countUnescapedSingleDollar(before);
  return openDisplayDollar || openBracket || singleDollarCount % 2 === 1;
}

function countUnescapedSingleDollar(value) {
  let count = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== "$") continue;
    if (value[index - 1] === "\\" || value[index - 1] === "$" || value[index + 1] === "$") continue;
    count += 1;
  }
  return count;
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

module.exports = {
  selectFinalReportBody,
  normalizeReportForStorage,
  normalizeReportForRepair,
  normalizeReferenceSection,
  normalizeMathBlocks,
  inspectMarkdownMath,
  normalizeMarkdownReportLayout,
  hasReferenceHeading,
  hasPendingReferenceHeading,
  referenceSectionHasUrl,
  extractHeadingSection,
  appendLinesToHeadingSection,
  renameHeading,
  looksAbruptlyTruncatedReport,
  extractPendingReferencesFromText,
  dedupeReferences,
  extractUrlsFromText,
  cleanSourceUrl,
  normalizeReferenceText,
  normalizeSourceKey,
  escapeRegExp
};
