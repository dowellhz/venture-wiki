const {
  normalizePdfMarkdown,
  splitMarkdownBlocks,
  cleanInlineMarkdown,
  cleanText
} = require("./entry-pdf-markdown.js");
const { SECTION_ORDER } = require("./entry-pdf-constants.js");
const {
  ensureSpace,
  resetCursorX,
  contentWidth,
  drawTextAt,
  renderKeyValueLine,
  renderTable
} = require("./entry-pdf-layout.js");
const {
  ensureBlockWithFollower,
  nextContentBlock,
  minimumBlockHeight,
  pageBottom
} = require("./pdf-core/pdf-pagination-policy.js");
const {
  hasFinancialDataStructure,
  renderFinancialDataStructure,
  estimateFinancialDataStartHeight
} = require("./entry-pdf-financial-renderer.js");
const {
  hasFinancingDataStructure,
  renderFinancingDataStructure,
  estimateFinancingDataStartHeight
} = require("./entry-pdf-financing-renderer.js");
const {
  projectCompanyEntrySections
} = require("../shared/company-detail-section-projection.js");
const { isMarkdownReportEntry } = require("./entry-pdf-entry-rules.js");
const { setPdfFont, withPdfFont } = require("./entry-pdf-fonts.js");
const { PDF_TYPOGRAPHY } = require("./entry-pdf-typography.js");
const { PDF_THEME } = require("./pdf-core/pdf-theme.js");

function shouldRenderPdfSections(entry = {}) {
  if (isMarkdownReportEntry(entry) && cleanText(entry.companyIntro || "")) return false;
  return true;
}

function orderedSections(sections) {
  const entries = Object.entries(sections).filter(([, value]) => cleanText(value));
  const rank = new Map(SECTION_ORDER.map((item, index) => [item, index]));
  return entries.sort(([a], [b]) => (rank.get(a) ?? 999) - (rank.get(b) ?? 999) || a.localeCompare(b, "zh-Hans-CN"));
}

function visibleOrderedSections(entry = {}) {
  if (entry.type === "公司") return projectCompanyEntrySections(entry);
  const sections = orderedSections(entry.sections || {});
  return sections;
}

function renderSection(doc, title, value, entry = {}) {
  const text = cleanText(value);
  const financialStructure = title === "财务与经营数据" ? entry.formattedSections?.财务与经营数据 : null;
  const financingStructure = ["本轮融资", "融资历史"].includes(title)
    ? entry.formattedSections?.[title]
    : null;
  const hasFinancialStructure = hasFinancialDataStructure(financialStructure);
  const hasFinancingStructure = hasFinancingDataStructure(financingStructure);
  if (!text && !hasFinancialStructure && !hasFinancingStructure) return;
  const blocks = hasFinancialStructure || hasFinancingStructure ? [] : buildEntryRenderBlocks(text);
  const leadingTableIndex = blocks.slice(0, 3).findIndex((block) => block?.type === "table");
  const leadingBlockHeight = leadingTableIndex >= 0
    ? blocks.slice(0, leadingTableIndex + 1)
      .reduce((sum, block) => sum + minimumBlockHeight(block), 0)
    : minimumBlockHeight(blocks[0]);
  const contentStartHeight = hasFinancialStructure
    ? estimateFinancialDataStartHeight(financialStructure)
    : hasFinancingStructure
      ? estimateFinancingDataStartHeight(financingStructure, title)
      : leadingBlockHeight;
  const tableLikeStart = hasFinancialStructure
    || hasFinancingStructure
    || leadingTableIndex >= 0;
  ensureSpace(doc, (tableLikeStart ? 96 : 34) + contentStartHeight);
  resetCursorX(doc);
  renderHeading(doc, title);
  if (hasFinancialStructure) renderFinancialDataStructure(doc, financialStructure, title);
  else if (hasFinancingStructure) renderFinancingDataStructure(doc, financingStructure, title);
  else renderEntryBlocks(doc, blocks);
  resetCursorX(doc);
  doc.moveDown(0.7);
}

function renderHeading(doc, title) {
  ensureSpace(doc, 30);
  resetCursorX(doc);
  doc.fontSize(12).fillColor("#10203a");
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  drawTextAt(doc, title, left, doc.y, { width, lineGap: 2 }, { bold: true });
  doc.moveTo(left, doc.y + 3).lineTo(doc.page.width - doc.page.margins.right, doc.y + 3).strokeColor("#d8e1ef").lineWidth(0.8).stroke();
  resetCursorX(doc);
  doc.moveDown(0.55);
}

function renderSectionGroupHeading(doc, title) {
  ensureSpace(doc, 46);
  if (doc.y > doc.page.margins.top + 8) doc.moveDown(0.8);
  resetCursorX(doc);
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  doc.fontSize(15).fillColor(PDF_THEME.colors.heading);
  drawTextAt(doc, title, left, doc.y, { width, lineGap: 3 }, { bold: true, role: "sans" });
  doc.moveTo(left, doc.y + 4)
    .lineTo(doc.page.width - doc.page.margins.right, doc.y + 4)
    .strokeColor(PDF_THEME.colors.heading)
    .lineWidth(1.2)
    .stroke();
  resetCursorX(doc);
  doc.moveDown(0.7);
}

function renderMarkdownBlocks(doc, markdown) {
  renderEntryBlocks(doc, buildEntryRenderBlocks(markdown));
}

function buildEntryRenderBlocks(markdown) {
  return splitMarkdownBlocks(normalizePdfMarkdown(markdown)).flatMap((block) => {
    if (block.type === "table") return [{ type: "table", rows: block.rows }];
    return String(block.text || "").split("\n")
      .map(parseEntryTextLine)
      .filter(Boolean);
  });
}

function parseEntryTextLine(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const quote = raw.match(/^>\s?(.*)$/);
  const line = quote ? quote[1] : raw;
  const heading = line.match(/^(#{1,6})\s+(.+)$/);
  if (heading) {
    return {
      type: "heading",
      level: Math.min(4, heading[1].length + 1),
      text: cleanInlineMarkdown(heading[2])
    };
  }
  const bullet = line.match(/^[-*+•]\s+(.+)/);
  if (bullet) return { type: "list", marker: "•", text: cleanInlineMarkdown(bullet[1]) };
  const ordered = line.match(/^(\d+[.、)])\s+(.+)/);
  if (ordered) {
    const text = cleanInlineMarkdown(ordered[2]);
    if (isStandaloneSubheading(text)) return { type: "heading", level: 3, text };
    return { type: "list", marker: ordered[1], text };
  }
  const text = cleanInlineMarkdown(line);
  if (!text) return null;
  if (isStandaloneSubheading(text)) return { type: "heading", level: 3, text };
  const keyValue = parsePdfKeyValueLine(text);
  if (keyValue) return { type: "keyValue", ...keyValue };
  if (quote) return { type: "quote", text };
  return { type: "paragraph", text };
}

function renderEntryBlocks(doc, blocks = []) {
  blocks.forEach((block, index) => {
    const nextBlock = nextContentBlock(blocks, index);
    const nextIndex = nextBlock ? blocks.indexOf(nextBlock, index + 1) : -1;
    const followingBlock = nextIndex >= 0 ? nextContentBlock(blocks, nextIndex) : null;
    ensureBlockWithFollower(doc, block, nextBlock, followingBlock);
    renderEntryBlock(doc, block);
  });
}

function renderEntryBlock(doc, block = {}) {
  resetCursorX(doc);
  if (block.type === "table") {
    renderTable(doc, block.rows);
    return;
  }
  if (block.type === "heading") {
    renderEmbeddedHeading(doc, block.text, block.level);
    return;
  }
  if (block.type === "keyValue") {
    renderKeyValueLine(doc, block.key, block.value);
    doc.moveDown(0.22);
    return;
  }
  if (block.type === "list") {
    renderListItem(doc, block.marker, block.text);
    return;
  }
  if (block.type === "quote") {
    renderQuote(doc, block.text);
    return;
  }
  renderParagraph(doc, block.text);
}

function renderEmbeddedHeading(doc, text, level = 3) {
  const size = level <= 2 ? 12 : level === 3 ? 11.2 : 10.6;
  if (doc.y > doc.page.margins.top + 8) doc.moveDown(level <= 2 ? 0.38 : 0.18);
  doc.fontSize(size).fillColor(PDF_THEME.colors.heading);
  drawTextAt(doc, text, doc.page.margins.left, doc.y, {
    width: contentWidth(doc),
    lineGap: 3.5
  }, { bold: true, role: "sans" });
  doc.moveDown(level <= 2 ? 0.28 : 0.18);
}

function renderParagraph(doc, text) {
  const width = contentWidth(doc);
  let remaining = String(text || "-");
  while (remaining) {
    setParagraphStyle(doc);
    const lineHeight = doc.heightOfString("正文", {
      width,
      lineGap: PDF_TYPOGRAPHY.body.lineGap
    });
    if (
      pageBottom(doc) - doc.y < lineHeight + 4
      && doc.y > doc.page.margins.top + 2
    ) {
      doc.addPage();
      resetCursorX(doc);
      continue;
    }
    const availableHeight = Math.max(lineHeight, pageBottom(doc) - doc.y - 3);
    const chunk = fitTextToHeight(doc, remaining, width, availableHeight);
    doc.text(chunk.text, doc.page.margins.left, doc.y, {
      width,
      lineGap: PDF_TYPOGRAPHY.body.lineGap
    });
    remaining = chunk.rest;
    if (remaining) {
      doc.addPage();
      resetCursorX(doc);
    }
  }
  doc.moveDown(0.32);
}

function setParagraphStyle(doc) {
  setPdfFont(doc, { role: "body" });
  doc.fontSize(PDF_TYPOGRAPHY.body.fontSize).fillColor(PDF_THEME.colors.ink);
}

function fitTextToHeight(doc, text = "", width = 0, height = 0) {
  const value = String(text || "");
  const options = { width, lineGap: PDF_TYPOGRAPHY.body.lineGap };
  if (!value || doc.heightOfString(value, options) <= height) {
    return { text: value, rest: "" };
  }
  let low = 1;
  let high = value.length;
  let best = 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (doc.heightOfString(value.slice(0, middle), options) <= height) {
      best = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const cut = preferredTextBoundary(value, best);
  return {
    text: value.slice(0, cut),
    rest: value.slice(cut)
  };
}

function preferredTextBoundary(text = "", maximum = 1) {
  const upper = Math.max(1, Math.min(String(text || "").length, maximum));
  const lower = Math.max(1, Math.floor(upper * 0.65));
  for (let index = upper; index >= lower; index -= 1) {
    if (/[\s，。；;、！？!?]/.test(text[index - 1] || "")) return index;
  }
  return upper;
}

function renderListItem(doc, marker, text) {
  const left = doc.page.margins.left;
  const markerWidth = String(marker || "").length > 2 ? 26 : 18;
  const textWidth = contentWidth(doc) - markerWidth;
  setPdfFont(doc, { role: "body" });
  doc.fontSize(PDF_TYPOGRAPHY.list.fontSize);
  const height = doc.heightOfString(text || "-", {
    width: textWidth,
    lineGap: PDF_TYPOGRAPHY.list.lineGap
  });
  ensureSpace(doc, Math.min(100, height + 8));
  const y = doc.y;
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(PDF_TYPOGRAPHY.list.fontSize)
      .fillColor(PDF_THEME.colors.muted)
      .text(marker || "•", left, y, {
        width: markerWidth,
        lineBreak: false
      });
  });
  withPdfFont(doc, { role: "body" }, () => {
    doc.fontSize(PDF_TYPOGRAPHY.list.fontSize)
      .fillColor(PDF_THEME.colors.ink)
      .text(text, left + markerWidth, y, {
        width: textWidth,
        lineGap: PDF_TYPOGRAPHY.list.lineGap
      });
  });
  doc.y = y + height;
  resetCursorX(doc);
  doc.moveDown(0.25);
}

function renderQuote(doc, text) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  setPdfFont(doc, { role: "body" });
  doc.fontSize(PDF_TYPOGRAPHY.quote.fontSize);
  const height = doc.heightOfString(text || "-", {
    width: width - 16,
    lineGap: PDF_TYPOGRAPHY.quote.lineGap
  });
  ensureSpace(doc, Math.min(100, height + 10));
  const y = doc.y;
  doc.save()
    .strokeColor(PDF_THEME.colors.quoteRule)
    .lineWidth(2)
    .moveTo(left, y)
    .lineTo(left, y + Math.max(18, height))
    .stroke()
    .restore();
  withPdfFont(doc, { role: "body" }, () => {
    doc.fontSize(PDF_TYPOGRAPHY.quote.fontSize)
      .fillColor("#475569")
      .text(text, left + 12, y, {
        width: width - 16,
        lineGap: PDF_TYPOGRAPHY.quote.lineGap
      });
  });
  doc.y = y + height;
  resetCursorX(doc);
  doc.moveDown(0.3);
}

function parsePdfKeyValueLine(content) {
  const text = String(content || "").trim();
  const colonIndex = findTopLevelColon(text);
  if (colonIndex <= 0) return null;
  const key = text.slice(0, colonIndex).trim();
  const value = text.slice(colonIndex + 1).trim();
  if (!key || !value || key.length > 30) return null;
  if (/[。；;，,、|]/.test(key)) return null;
  return { key, value };
}

function findTopLevelColon(text) {
  let roundDepth = 0;
  let squareDepth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "（" || char === "(") roundDepth += 1;
    else if ((char === "）" || char === ")") && roundDepth > 0) roundDepth -= 1;
    else if (char === "【" || char === "[" || char === "《") squareDepth += 1;
    else if ((char === "】" || char === "]" || char === "》") && squareDepth > 0) squareDepth -= 1;
    else if ((char === "：" || char === ":") && roundDepth === 0 && squareDepth === 0) return index;
  }
  return -1;
}

function isStandaloneSubheading(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 18) return false;
  if (/[。；;，,：:、|]/.test(text)) return false;
  if (/^\d/.test(text)) return false;
  return SECTION_ORDER.includes(text) || ["简介", "一句话简介", "摘要", "正文", "目录"].includes(text);
}

module.exports = {
  shouldRenderPdfSections,
  visibleOrderedSections,
  renderSection,
  renderSectionGroupHeading,
  renderHeading,
  renderMarkdownBlocks,
  parsePdfKeyValueLine,
  __private: {
    buildEntryRenderBlocks,
    fitTextToHeight,
    parseEntryTextLine,
    preferredTextBoundary,
    renderParagraph
  }
};
