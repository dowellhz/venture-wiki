"use strict";

const { cleanInlineMarkdown, normalizePdfMarkdown } = require("../entry-pdf-markdown.js");
const { parseMarkdownDocument } = require("../markdown-pdf-parser.js");
const {
  buildWeeklyFinancingPresentationDataset
} = require("./weekly-financing-presentation-dataset.js");

const DEFAULT_MAX_CHARS = 42_000;
const MAX_SECTION_CHARS = 3_200;
const MAX_SECTIONS = 36;

function buildEntryPresentationSourceDocument(entry = {}, state = {}, options = {}) {
  const maxChars = positiveInteger(options.maxChars, DEFAULT_MAX_CHARS);
  const sections = entry.renderMode === "markdown"
    ? buildMarkdownSections(entry.companyIntro || "", { maxTotalChars: Math.max(8_000, maxChars - 4_000) })
    : buildStructuredSections(entry);
  const references = buildReferenceIndex(entry, state);
  const structuredData = normalizeStructuredData(entry.weeklyFinancing);
  const analyticsDataset = buildWeeklyFinancingPresentationDataset(entry);
  const sourceText = clipSourceText([
    `标题：${cleanText(entry.title)}`,
    `类型：${cleanText(entry.type)}`,
    entry.summary ? `摘要：${cleanText(entry.summary)}` : "",
    structuredData ? `结构化周报数据：${structuredData}` : "",
    ...sections.flatMap((section) => [
      `章节：${section.title}`,
      ...section.items
    ])
  ].filter(Boolean).join("\n"), maxChars);
  return {
    title: cleanText(entry.title),
    entryType: cleanText(entry.type),
    summary: cleanText(entry.summary),
    structuredData,
    sections,
    references,
    analyticsDataset,
    sourceText
  };
}

function buildMarkdownSections(markdown = "", options = {}) {
  const blocks = parseMarkdownDocument(normalizePdfMarkdown(String(markdown || "")));
  const detailed = collectMarkdownSections(blocks, 2);
  const selected = detailed.length <= MAX_SECTIONS
    ? detailed
    : selectBalancedSections(collectMarkdownSections(blocks, 1), MAX_SECTIONS);
  const maximumPerSection = resolveSectionCharBudget(selected.length, options.maxTotalChars);
  return selected.map((section) => clipSection(section, maximumPerSection));
}

function collectMarkdownSections(blocks = [], maximumHeadingLevel = 2) {
  const sections = [];
  let current = createSection("报告正文");
  const flush = () => {
    if (!current.items.length) return;
    sections.push(current);
  };
  for (const block of blocks) {
    if (block.type === "heading" && block.level <= maximumHeadingLevel) {
      flush();
      current = createSection(block.text || "报告正文");
      continue;
    }
    if (block.type === "heading") {
      const heading = cleanText(block.text || "");
      if (heading) current.items.push(`子节：${heading}`);
      continue;
    }
    if (block.type === "table") {
      const rows = Array.isArray(block.rows) ? block.rows : [];
      const tableItems = rows.slice(0, 12).map((row) => (
        (row || []).slice(0, 8).map((cell) => cleanText(cell)).join(" | ")
      )).filter(Boolean);
      current.items.push(...tableItems);
      continue;
    }
    if (["blank", "rule", "pagebreak"].includes(block.type)) continue;
    const text = cleanText(block.text || "");
    if (text) current.items.push(...splitSourceFragments(text));
  }
  flush();
  return sections;
}

function clipSection(section = {}, maximum = MAX_SECTION_CHARS) {
  return { ...section, items: clipSectionItems(section.items, maximum) };
}

function selectBalancedSections(sections = [], maximum = MAX_SECTIONS) {
  if (sections.length <= maximum) return sections;
  if (maximum <= 1) return sections.slice(-1);
  const selected = [];
  const lastIndex = sections.length - 1;
  for (let index = 0; index < maximum; index += 1) {
    const sourceIndex = Math.round((index * lastIndex) / (maximum - 1));
    const section = sections[sourceIndex];
    if (section && !selected.includes(section)) selected.push(section);
  }
  return selected;
}

function buildStructuredSections(entry = {}) {
  const sections = [];
  const append = (title, value) => {
    const items = splitItems(value);
    if (!items.length || sections.length >= MAX_SECTIONS) return;
    sections.push({ title: cleanText(title), items: clipSectionItems(items) });
  };
  append("核心摘要", entry.summary);
  append(entry.type === "人物" ? "人物简介" : "公司简介", entry.companyIntro);
  Object.entries(entry.sections || {}).forEach(([title, value]) => append(title, value));
  return sections;
}

function buildReferenceIndex(entry = {}, state = {}) {
  const sourceIds = new Set((entry.sourceIds || []).map(String));
  const sources = (state.sources || []).filter((source) => (
    sourceIds.size ? sourceIds.has(String(source.id)) : (source.usedBy || []).includes(entry.id)
  ));
  const citations = Array.from(new Set(
    String(entry.companyIntro || "").match(/\[(?:S|R)\d+\]/gi) || []
  ));
  return {
    citationCodes: citations,
    sourceIds: sources.map((source) => String(source.id || "")).filter(Boolean),
    sources: sources.map((source) => ({
      id: String(source.id || ""),
      title: cleanText(source.title || source.filename || "来源"),
      url: publicSourceUrl(source)
    }))
  };
}

function publicSourceUrl(source = {}) {
  const candidates = [
    ...(source.publicPages || []).map((page) => page?.url),
    source.url,
    source.path
  ];
  return String(candidates.find((value) => /^https?:\/\//i.test(String(value || ""))) || "");
}

function normalizeStructuredData(value) {
  if (!value) return "";
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value));
    } catch {
      return cleanText(value).slice(0, 8_000);
    }
  }
  if (typeof value === "object") {
    try {
      return JSON.stringify(value).slice(0, 8_000);
    } catch {
      return "";
    }
  }
  return "";
}

function clipSectionItems(items = [], maximum = MAX_SECTION_CHARS) {
  const normalized = items.map(cleanText).filter(Boolean);
  const clipped = normalized.map((text) => text.slice(0, 520));
  if (clipped.reduce((total, text) => total + text.length, 0) <= maximum) return clipped;
  const result = [];
  const selectedIndexes = [];
  let used = 0;
  for (const index of buildBalancedIndexes(clipped.length)) {
    const text = clipped[index];
    if (!text || used + text.length > maximum) continue;
    selectedIndexes.push(index);
    used += text.length;
  }
  selectedIndexes.sort((a, b) => a - b);
  selectedIndexes.forEach((index) => result.push(clipped[index]));
  return result;
}

function buildBalancedIndexes(length) {
  if (length <= 0) return [];
  const indexes = [];
  const seen = new Set();
  const append = (index) => {
    if (index < 0 || index >= length || seen.has(index)) return;
    seen.add(index);
    indexes.push(index);
  };
  for (let divisions = 1; divisions < length; divisions *= 2) {
    for (let part = 0; part <= divisions; part += 1) {
      append(Math.round((part * (length - 1)) / divisions));
    }
  }
  for (let index = 0; index < length; index += 1) append(index);
  return indexes;
}

function splitSourceFragments(value, maximum = 520) {
  const text = cleanText(value);
  if (!text || text.length <= maximum) return text ? [text] : [];
  const sentences = text.split(/(?<=[。！？；.!?;])\s*/u).map(cleanText).filter(Boolean);
  const fragments = [];
  let current = "";
  const flush = () => {
    if (current) fragments.push(current);
    current = "";
  };
  for (const sentence of sentences) {
    if (sentence.length > maximum) {
      flush();
      for (let offset = 0; offset < sentence.length; offset += maximum) {
        fragments.push(sentence.slice(offset, offset + maximum));
      }
      continue;
    }
    const combined = current ? `${current} ${sentence}` : sentence;
    if (combined.length > maximum) flush();
    current = current ? `${current} ${sentence}` : sentence;
  }
  flush();
  return fragments;
}

function resolveSectionCharBudget(sectionCount, maxTotalChars) {
  const total = Number(maxTotalChars);
  if (!Number.isFinite(total) || total <= 0 || sectionCount <= 0) return MAX_SECTION_CHARS;
  return Math.max(600, Math.min(MAX_SECTION_CHARS, Math.floor(total / sectionCount)));
}

function clipSourceText(value, maximum) {
  const text = String(value || "").trim();
  return text.length <= maximum ? text : text.slice(0, maximum);
}

function splitItems(value) {
  return String(value || "").split(/\n+/).map(cleanText).filter(Boolean);
}

function createSection(title) {
  return { title: cleanText(title) || "报告正文", items: [] };
}

function cleanText(value) {
  return cleanInlineMarkdown(String(value || ""))
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function positiveInteger(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

module.exports = {
  DEFAULT_MAX_CHARS,
  MAX_SECTION_CHARS,
  MAX_SECTIONS,
  buildEntryPresentationSourceDocument,
  buildMarkdownSections,
  buildReferenceIndex,
  selectBalancedSections
};
