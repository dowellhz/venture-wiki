"use strict";

const { projectCompanyEntrySections } = require("../../shared/company-detail-section-projection.js");
const { buildFinancingDataRows } = require("../entry-pdf-financing-renderer.js");
const { cleanInlineMarkdown, normalizePdfMarkdown } = require("../entry-pdf-markdown.js");
const { parseMarkdownDocument } = require("../markdown-pdf-parser.js");
const { buildPdfSourceRows } = require("../entry-pdf-source-references.js");
const { buildChartSlide } = require("./entry-presentation-chart-planner.js");
const {
  resolvePresentationEntryRevision
} = require("./presentation-slide-plan-metadata.js");
const {
  finalizePresentationPlan
} = require("./presentation-plan-finalizer.js");

const MAX_BULLETS_PER_SLIDE = 6;
const MAX_BULLET_CHARS = 120;
const MAX_SLIDE_TEXT_CHARS = 540;
const MAX_TABLE_ROWS_PER_SLIDE = 7;
const MAX_TABLE_COLUMNS = 6;

function buildEntryPresentationPlan(entry = {}, state = {}, options = {}) {
  const generatedAt = normalizeDate(options.now?.() || options.generatedAt || new Date());
  const title = cleanPresentationText(entry.title || "Enterprise Wiki 报告") || "Enterprise Wiki 报告";
  const slides = [buildCoverSlide(entry, title, generatedAt)];
  if (isMarkdownReport(entry)) {
    appendMarkdownSlides(slides, "报告正文", normalizePdfMarkdown(entry.companyIntro || ""));
  } else {
    appendStructuredEntrySlides(slides, entry);
  }
  appendSourceSlides(slides, entry, state);
  return finalizePresentationPlan({
    schemaVersion: 3,
    entryId: String(entry.id || ""),
    entryRevision: resolvePresentationEntryRevision(entry),
    title,
    entryType: String(entry.type || "条目"),
    generatedAt,
    slides
  }, { entry });
}

function buildCoverSlide(entry, title, generatedAt) {
  return {
    kind: "cover",
    title,
    subtitle: clippedText(entry.summary || entry.companyIntro || "Enterprise Wiki 研究报告", 180),
    tags: [entry.type, entry.status].map(cleanPresentationText).filter(Boolean),
    generatedAt
  };
}

function appendStructuredEntrySlides(slides, entry) {
  const summary = cleanPresentationText(entry.summary || "");
  if (summary) appendBulletSlides(slides, "核心摘要", splitTextItems(summary), { kicker: entry.type || "条目" });
  const intro = cleanPresentationText(entry.companyIntro || "");
  if (intro && normalizeComparable(intro) !== normalizeComparable(summary)) {
    appendMarkdownSlides(slides, entry.type === "人物" ? "人物简介" : "公司简介", entry.companyIntro);
  }
  const sectionEntries = entry.type === "公司"
    ? projectCompanyEntrySections(entry)
    : orderedSectionEntries(entry.sections || {});
  for (const [title, content] of sectionEntries) {
    const formatted = entry.formattedSections?.[title];
    if (appendFormattedSectionSlides(slides, title, formatted)) continue;
    appendMarkdownSlides(slides, title, content);
  }
}

function appendFormattedSectionSlides(slides, title, formatted) {
  if (formatted?.kind === "financingData") {
    const rows = buildFinancingDataRows(formatted, title);
    if (rows.length > 1) {
      appendTableSlides(slides, title, rows[0], rows.slice(1));
      return true;
    }
  }
  if (formatted?.kind !== "financialData" || !Array.isArray(formatted.tables)) return false;
  let appended = false;
  for (const table of formatted.tables) {
    const headers = (table?.headers || []).map(cleanPresentationText).filter(Boolean);
    const rows = (table?.rows || []).map((row) => (
      Array.from({ length: headers.length }, (_, index) => cleanPresentationText(row?.[index] || "-"))
    )).filter((row) => row.some((cell) => cell && cell !== "-"));
    if (!headers.length || !rows.length) continue;
    appendTableSlides(slides, cleanPresentationText(table.title) || title, headers, rows);
    const notes = (table.notes || []).map(cleanPresentationText).filter(Boolean);
    if (notes.length) appendBulletSlides(slides, `${title} · 说明`, notes, { kicker: "数据口径" });
    appended = true;
  }
  return appended;
}

function appendMarkdownSlides(slides, baseTitle, markdown) {
  const blocks = parseMarkdownDocument(String(markdown || ""));
  let currentTitle = cleanPresentationText(baseTitle) || "内容";
  let sectionTitle = "";
  let items = [];
  const flushItems = () => {
    appendBulletSlides(slides, currentTitle, items, { sectionTitle });
    items = [];
  };
  for (const block of blocks) {
    if (block.type === "heading") {
      if (block.level <= 2) {
        flushItems();
        const heading = cleanPresentationText(block.text) || currentTitle;
        if (block.level === 1) sectionTitle = heading;
        currentTitle = heading;
      } else {
        items.push(cleanPresentationText(block.text));
      }
      continue;
    }
    if (block.type === "table") {
      flushItems();
      const rows = Array.isArray(block.rows) ? block.rows : [];
      if (rows.length > 1) {
        const chartSlide = buildChartSlide({ title: currentTitle, headers: rows[0], rows: rows.slice(1) });
        if (chartSlide) slides.push({ ...chartSlide, sectionTitle });
        else appendTableSlides(slides, currentTitle, rows[0], rows.slice(1), { sectionTitle });
      }
      continue;
    }
    if (block.type === "pagebreak") {
      flushItems();
      continue;
    }
    if (["blank", "rule"].includes(block.type)) continue;
    const prefix = block.type === "reference" ? `${block.marker || ""} ` : "";
    const text = cleanPresentationText(`${prefix}${block.text || ""}`);
    if (text) items.push(text);
  }
  flushItems();
}

function appendBulletSlides(slides, title, rawItems = [], options = {}) {
  const groupPrefix = `content-${slides.length + 1}`;
  const groups = rawItems.map((item, index) => ({
    id: `${groupPrefix}-${index + 1}`,
    items: splitTextItems(item)
  })).filter((group) => group.items.length);
  let page = [];
  let pageGroups = [];
  let charCount = 0;
  const flush = () => {
    if (!page.length) return;
    const continuation = slides.some((slide) => slide.kind === "bullets" && slide.baseTitle === title);
    slides.push({
      kind: "bullets",
      baseTitle: title,
      title: continuation ? `${title}（续）` : title,
      kicker: cleanPresentationText(options.kicker || ""),
      sectionTitle: cleanPresentationText(options.sectionTitle || ""),
      bullets: page,
      bulletGroups: pageGroups
    });
    page = [];
    pageGroups = [];
    charCount = 0;
  };
  for (const group of groups) {
    for (const item of group.items) {
      if (page.length >= MAX_BULLETS_PER_SLIDE || charCount + item.length > MAX_SLIDE_TEXT_CHARS) flush();
      page.push(item);
      const activeGroup = pageGroups.at(-1);
      if (activeGroup?.id === group.id) {
        activeGroup.items.push(item);
        activeGroup.continued = true;
      } else {
        pageGroups.push({
          id: group.id,
          items: [item],
          continued: group.items.length > 1
        });
      }
      charCount += item.length;
    }
  }
  flush();
}

function appendTableSlides(slides, title, rawHeaders = [], rawRows = [], options = {}) {
  const headers = rawHeaders.map(cleanPresentationText);
  const rows = rawRows.map((row) => headers.map((_header, index) => cleanPresentationText(row?.[index] || "-")));
  for (const partition of partitionWideTable(headers, rows)) {
    for (let offset = 0; offset < partition.rows.length; offset += MAX_TABLE_ROWS_PER_SLIDE) {
      const rowChunk = partition.rows.slice(offset, offset + MAX_TABLE_ROWS_PER_SLIDE);
      slides.push({
        kind: "table",
        baseTitle: title,
        title: offset > 0 || partition.part > 1 ? `${title}（续 ${partition.part}）` : title,
        sectionTitle: cleanPresentationText(options.sectionTitle || ""),
        headers: partition.headers,
        rows: rowChunk
      });
    }
  }
}

function partitionWideTable(headers, rows) {
  if (headers.length <= MAX_TABLE_COLUMNS) return [{ part: 1, headers, rows }];
  const partitions = [];
  const firstHeader = headers[0];
  for (let offset = 1, part = 1; offset < headers.length; offset += MAX_TABLE_COLUMNS - 1, part += 1) {
    const indexes = Array.from(
      { length: Math.min(MAX_TABLE_COLUMNS - 1, headers.length - offset) },
      (_, index) => offset + index
    );
    partitions.push({
      part,
      headers: [firstHeader, ...indexes.map((index) => headers[index])],
      rows: rows.map((row) => [row[0], ...indexes.map((index) => row[index])])
    });
  }
  return partitions;
}

function appendSourceSlides(slides, entry, state) {
  const sourceIds = new Set(entry.sourceIds || []);
  const sources = (state.sources || []).filter((source) => (
    sourceIds.size
      ? sourceIds.has(source.id)
      : (source.usedBy || []).includes(entry.id)
  ));
  const rows = buildPdfSourceRows(sources, entry, state);
  if (!rows.length) {
    slides.push({
      kind: "sources",
      title: "来源说明",
      sources: [],
      note: "本演示文稿基于当前已发布条目生成；条目未关联可展示的外部来源。"
    });
    return;
  }
  for (let offset = 0; offset < rows.length; offset += MAX_TABLE_ROWS_PER_SLIDE) {
    slides.push({
      kind: "sources",
      title: offset ? "参考来源（续）" : "参考来源",
      sources: rows.slice(offset, offset + MAX_TABLE_ROWS_PER_SLIDE).map((row) => ({
        code: row.no,
        title: row.sourceText,
        detail: [row.refText, row.time].filter(Boolean).join(" · "),
        url: row.refUrl || ""
      }))
    });
  }
}

function splitTextItems(value = "") {
  const text = cleanPresentationText(value);
  if (!text) return [];
  const paragraphs = text.split(/\n+/).map(cleanPresentationText).filter(Boolean);
  return paragraphs.flatMap((paragraph) => splitLongText(paragraph, MAX_BULLET_CHARS));
}

function splitLongText(text, limit) {
  const value = String(text || "").trim();
  if (!value || value.length <= limit) return value ? [value] : [];
  const chunks = [];
  let remaining = value;
  while (remaining.length > limit) {
    const minimum = Math.floor(limit * 0.55);
    let cut = limit;
    for (let index = limit; index >= minimum; index -= 1) {
      if (/[。！？；;，,、\s]/.test(remaining[index - 1] || "")) {
        cut = index;
        break;
      }
    }
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks.filter(Boolean);
}

function orderedSectionEntries(sections) {
  return Object.entries(sections || {})
    .map(([title, content]) => [cleanPresentationText(title), content])
    .filter(([title, content]) => title && cleanPresentationText(content));
}

function cleanPresentationText(value = "") {
  return cleanInlineMarkdown(String(value || ""))
    .replace(/【来源：[^】]*】/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeComparable(value = "") {
  return cleanPresentationText(value).replace(/\s+/g, "").toLowerCase();
}

function clippedText(value, maximum) {
  const text = cleanPresentationText(value);
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
}

function isMarkdownReport(entry = {}) {
  return entry.renderMode === "markdown" && ["行业", "速递"].includes(entry.type);
}

function normalizeDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

module.exports = {
  MAX_BULLETS_PER_SLIDE,
  MAX_BULLET_CHARS,
  MAX_SLIDE_TEXT_CHARS,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS_PER_SLIDE,
  buildEntryPresentationPlan,
  cleanPresentationText,
  partitionWideTable,
  splitTextItems
};
