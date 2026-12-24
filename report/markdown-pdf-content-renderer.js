"use strict";

const { setPdfFont, withPdfFont } = require("./entry-pdf-fonts.js");
const { renderTable } = require("./entry-pdf-layout.js");
const { PDF_TYPOGRAPHY } = require("./entry-pdf-typography.js");
const { PDF_THEME } = require("./pdf-core/pdf-theme.js");
const {
  contentWidth,
  ensureSpace,
  ensureBlockWithFollower,
  nextContentBlock
} = require("./pdf-core/pdf-pagination-policy.js");
const { parseMarkdownDocument } = require("./markdown-pdf-parser.js");

function renderMarkdownContent(doc, markdown = "", { theme = PDF_THEME } = {}) {
  const blocks = parseMarkdownDocument(markdown);
  blocks.forEach((block, index) => {
    const nextBlock = nextContentBlock(blocks, index);
    const nextIndex = nextBlock ? blocks.indexOf(nextBlock, index + 1) : -1;
    const followingBlock = nextIndex >= 0 ? nextContentBlock(blocks, nextIndex) : null;
    ensureBlockWithFollower(doc, block, nextBlock, followingBlock);
    if (block.type === "table") {
      renderTable(doc, block.rows.map((row) => row.map(cleanInlineMarkdown)), { theme });
      return;
    }
    renderBlock(doc, block, theme);
  });
}

function renderBlock(doc, block = {}, theme = PDF_THEME) {
  const text = String(block.text || "").trim();
  if (block.type === "pagebreak") {
    if (doc.y > doc.page.margins.top + 2) doc.addPage();
    return;
  }
  if (block.type === "blank") {
    doc.moveDown(0.28);
    return;
  }
  if (block.type === "heading") {
    renderHeading(doc, text, block.level, theme);
    return;
  }
  if (block.type === "list") {
    writeListItem(doc, block.marker, text, { theme });
    return;
  }
  if (block.type === "reference") {
    writeReference(doc, block.marker, text, theme);
    return;
  }
  if (block.type === "quote") {
    renderQuote(doc, text, theme);
    return;
  }
  if (block.type === "code") {
    renderCodeBlock(doc, block.text, theme);
    return;
  }
  if (block.type === "rule") {
    drawAccentRule(doc, {
      width: contentWidth(doc),
      color: theme.colors.border,
      weight: 0.8,
      gap: 8
    });
    return;
  }
  if (/^(来源|参考来源)：/.test(text)) {
    writeText(doc, text, {
      size: 8.9,
      color: theme.colors.muted,
      gap: 2.8,
      role: theme.bodyFontRole
    });
    return;
  }
  writeText(doc, text, {
    size: theme.typography.body.fontSize,
    color: theme.colors.ink,
    gap: theme.typography.body.lineGap,
    role: theme.bodyFontRole
  });
}

function renderHeading(doc, text, level = 1, theme = PDF_THEME) {
  if (theme.variant === "meetingPrep") {
    renderMeetingPrepHeading(doc, text, level, theme);
    return;
  }
  if (level === 1) {
    writeText(doc, text, {
      size: headingFontSize(level),
      color: "#0f172a",
      bold: true,
      gap: 6
    });
    drawAccentRule(doc, {
      width: 96,
      color: PDF_THEME.colors.accent,
      weight: 2.2,
      gap: 9
    });
    return;
  }
  if (level === 2) {
    if (doc.y > doc.page.margins.top + 8) doc.moveDown(0.55);
    drawAccentRule(doc, { width: 42, color: "#c8d2e2", weight: 1, gap: 5 });
    writeText(doc, text, {
      size: headingFontSize(level),
      color: "#111827",
      bold: true,
      gap: 4
    });
    return;
  }
  doc.moveDown(level === 3 ? 0.15 : 0.08);
  writeText(doc, text, {
    size: headingFontSize(level),
    color: level <= 4 ? "#1f2937" : "#334155",
    bold: true,
    gap: 3
  });
}

function renderMeetingPrepHeading(doc, text, level, theme) {
  const width = contentWidth(doc);
  if (level === 1) {
    writeText(doc, text, {
      size: 22,
      color: theme.colors.heading,
      bold: true,
      gap: 7
    });
    drawAccentRule(doc, {
      width,
      color: theme.colors.border,
      weight: 0.7,
      gap: 10
    });
    return;
  }
  if (level === 2) {
    if (doc.y > doc.page.margins.top + 8) doc.moveDown(0.72);
    drawAccentRule(doc, {
      width,
      color: theme.colors.border,
      weight: 0.7,
      gap: 13
    });
    writeText(doc, text, {
      size: 18,
      color: theme.colors.heading,
      bold: true,
      gap: 7
    });
    return;
  }
  doc.moveDown(level === 3 ? 0.24 : 0.1);
  writeText(doc, text, {
    size: level === 3 ? 13.2 : level === 4 ? 11.8 : 10.8,
    color: level <= 3 ? theme.colors.heading : theme.colors.ink,
    bold: true,
    gap: level === 3 ? 4.5 : 3.5
  });
}

function headingFontSize(level = 1) {
  if (level <= 1) return 22;
  if (level === 2) return 15;
  if (level === 3) return 12.5;
  if (level === 4) return 11.5;
  return 10.5;
}

function renderQuote(doc, text, theme = PDF_THEME) {
  const value = cleanInlineMarkdown(text);
  const x = doc.page.margins.left;
  const width = contentWidth(doc);
  setPdfFont(doc, { role: theme.bodyFontRole });
  doc.fontSize(theme.typography.quote.fontSize);
  const height = doc.heightOfString(value || "-", {
    width: width - 16,
    lineGap: theme.typography.quote.lineGap
  });
  ensureSpace(doc, height + 10);
  const y = doc.y;
  doc.save()
    .strokeColor(theme.colors.quoteRule)
    .lineWidth(2)
    .moveTo(x, y)
    .lineTo(x, y + Math.max(18, height))
    .stroke()
    .restore();
  withPdfFont(doc, { role: theme.bodyFontRole }, () => {
    doc.x = x + 12;
    doc.y = y;
    doc.fontSize(theme.typography.quote.fontSize)
      .fillColor(theme.colors.muted)
      .text(value, {
        width: width - 16,
        lineGap: theme.typography.quote.lineGap
      });
  });
  doc.x = x;
  doc.moveDown(0.3);
}

function renderCodeBlock(doc, text = "", theme = PDF_THEME) {
  const value = cleanInlineMarkdown(text);
  const width = contentWidth(doc);
  setPdfFont(doc, { role: "sans" });
  doc.fontSize(8.5);
  const height = Math.max(30, doc.heightOfString(value, {
    width: width - 18,
    lineGap: 3
  }) + 16);
  ensureSpace(doc, height + 8);
  const x = doc.page.margins.left;
  const y = doc.y;
  doc.save()
    .roundedRect(x, y, width, height, 3)
    .fillAndStroke(theme.colors.alternateFill, theme.colors.border)
    .restore();
  doc.fontSize(8.5).fillColor(theme.colors.ink).text(value, x + 9, y + 8, {
    width: width - 18,
    lineGap: 3
  });
  doc.y = y + height + 4;
  doc.x = x;
}

function writeText(doc, text, {
  size = PDF_TYPOGRAPHY.body.fontSize,
  color = PDF_THEME.colors.ink,
  bold = false,
  indent = 0,
  gap = PDF_TYPOGRAPHY.body.lineGap,
  role = "body"
} = {}) {
  const value = cleanInlineMarkdown(text);
  const width = contentWidth(doc);
  setPdfFont(doc, { role: bold ? "sans" : role, bold });
  doc.fontSize(size);
  const height = doc.heightOfString(value || "-", { width, lineGap: gap, indent });
  ensureSpace(doc, height + 8);
  withPdfFont(doc, { role: bold ? "sans" : role, bold }, () => {
    doc.fontSize(size).fillColor(color).text(value, {
      lineGap: gap,
      indent,
      continued: false
    });
  });
}

function writeListItem(doc, marker, text, {
  size,
  color,
  gap,
  theme = PDF_THEME
} = {}) {
  size ??= theme.typography.list.fontSize;
  color ||= theme.colors.ink;
  gap ??= theme.typography.list.lineGap;
  const value = cleanInlineMarkdown(text);
  const richText = splitLeadingStrongText(text);
  const startX = doc.page.margins.left;
  const markerWidth = String(marker || "").length > 2 ? 24 : 16;
  const width = contentWidth(doc) - markerWidth;
  setPdfFont(doc, { role: theme.bodyFontRole });
  doc.fontSize(size);
  const height = doc.heightOfString(value || "-", { width, lineGap: gap });
  ensureSpace(doc, height + 8);
  const y = doc.y;
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(size).fillColor(theme.colors.ink).text(marker, startX, y, {
      width: markerWidth,
      lineBreak: false
    });
  });
  if (richText) {
    doc.x = startX + markerWidth;
    doc.y = y;
    withPdfFont(doc, { role: "sans", bold: true }, () => {
      doc.fontSize(size).fillColor(color).text(richText.strong, {
        width,
        lineGap: gap,
        continued: Boolean(richText.rest)
      });
    });
    if (richText.rest) withPdfFont(doc, { role: theme.bodyFontRole }, () => {
      doc.fontSize(size).fillColor(color).text(` ${richText.rest}`, {
        width,
        lineGap: gap
      });
    });
  } else withPdfFont(doc, { role: theme.bodyFontRole }, () => {
    doc.x = startX + markerWidth;
    doc.y = y;
    doc.fontSize(size).fillColor(color).text(value, {
      width,
      lineGap: gap
    });
  });
  doc.x = startX;
  doc.moveDown(0.22);
}

function writeReference(doc, marker, text, theme = PDF_THEME) {
  const reference = referenceDisplay(text);
  const startX = doc.page.margins.left;
  const markerWidth = 26;
  const width = contentWidth(doc) - markerWidth;
  setPdfFont(doc, { role: theme.bodyFontRole });
  doc.fontSize(8.9);
  const height = doc.heightOfString(reference.label, { width, lineGap: 3.6 });
  ensureSpace(doc, height + 8);
  const y = doc.y;
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(8.7).fillColor(theme.colors.muted).text(marker, startX, y, {
      width: markerWidth,
      lineBreak: false
    });
  });
  withPdfFont(doc, { role: theme.bodyFontRole }, () => {
    doc.x = startX + markerWidth;
    doc.y = y;
    doc.fontSize(8.9).fillColor(theme.colors.muted).text(reference.label, {
      width,
      lineGap: 3.6,
      link: reference.url || undefined,
      underline: false
    });
  });
  doc.x = startX;
  doc.moveDown(0.2);
}

function splitLeadingStrongText(value = "") {
  const match = String(value || "").trim().match(/^\*\*([^*]+)\*\*\s*(.*)$/s);
  if (!match) return null;
  return {
    strong: cleanInlineMarkdown(match[1]),
    rest: cleanInlineMarkdown(match[2])
  };
}

function referenceDisplay(text = "") {
  const value = cleanInlineMarkdown(text);
  const url = value.match(/https?:\/\/\S+/)?.[0]?.replace(/[）),.;，。；]+$/, "") || "";
  if (!url) return { label: value, url: "" };
  const title = value.replace(url, "").replace(/\s*[-—–:：]\s*$/, "").trim();
  let domain = "";
  try {
    domain = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    domain = "";
  }
  return {
    label: [title, domain].filter(Boolean).join(" · ") || url,
    url
  };
}

function drawAccentRule(doc, {
  width = 64,
  color = PDF_THEME.colors.accent,
  weight = 1.2,
  gap = 6
} = {}) {
  const y = doc.y;
  doc.save()
    .strokeColor(color)
    .lineWidth(weight)
    .moveTo(doc.page.margins.left, y)
    .lineTo(doc.page.margins.left + width, y)
    .stroke()
    .restore();
  doc.y += gap;
}

function cleanInlineMarkdown(value = "") {
  return String(value || "")
    .replace(/\u0000/g, "")
    .replace(/✅/g, "已确认")
    .replace(/⚠️?/g, "待核实")
    .replace(/[🔶🟡]/gu, "合理推断")
    .replace(/[❌🔴]/gu, "未确认")
    .replace(/[🐻🐂]\s*/gu, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, href) => readableLinkText(label, href));
}

function readableLinkText(label = "", href = "") {
  const text = String(label || "").trim();
  const target = String(href || "").trim();
  if (!target || /^\/?\?(?:[^#]*&)?view=/i.test(target) || /^wiki:\/\//i.test(target)) return text;
  try {
    const url = new URL(target);
    const domain = url.hostname.replace(/^www\./, "");
    return domain && !text.includes(domain) ? `${text} (${domain})` : text;
  } catch {
    return text;
  }
}

module.exports = {
  renderMarkdownContent,
  cleanInlineMarkdown,
  headingFontSize,
  readableLinkText,
  referenceDisplay,
  splitLeadingStrongText
};
