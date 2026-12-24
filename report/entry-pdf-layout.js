const { cleanInlineMarkdown } = require("./entry-pdf-markdown.js");
const { setPdfFont, withPdfFont } = require("./entry-pdf-fonts.js");
const { PDF_TYPOGRAPHY } = require("./entry-pdf-typography.js");
const {
  ensureSpace,
  contentWidth
} = require("./pdf-core/pdf-pagination-policy.js");
const { renderPdfTable } = require("./pdf-core/pdf-table-layout.js");

function resetCursorX(doc) {
  doc.x = doc.page.margins.left;
}

function drawText(doc, text, options = {}, style = {}) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  return drawTextAt(doc, text, left, doc.y, { width, ...options }, style);
}

function drawTextAt(doc, text, x, y, options = {}, style = {}) {
  const textOptions = {
    continued: false,
    indent: 0,
    ...options
  };
  return withPdfFont(doc, {
    role: style.role || "body",
    bold: Boolean(style.bold)
  }, () => doc.text(text, x, y, textOptions));
}

function renderKeyValueLine(doc, key, value) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const label = `${key}：`;
  const link = /^https?:\/\//i.test(String(value || "").trim()) ? String(value).trim() : "";
  const displayValue = link && /^(?:URL|网址|链接|来源地址)$/i.test(String(key || "").trim())
    ? readableUrl(link)
    : value;
  setPdfFont(doc, { role: "sans", bold: true });
  doc.fontSize(9.4);
  const layout = keyValueLayout(doc.widthOfString(label) + 14, width);
  setPdfFont(doc, { role: "body" });
  doc.fontSize(9.6);
  const valueHeight = doc.heightOfString(displayValue, {
    width: layout.stacked ? width : width - layout.labelWidth,
    lineGap: 3.4
  });
  const labelHeight = layout.stacked ? 15 : doc.heightOfString(label, {
    width: layout.labelWidth,
    lineGap: 3.2
  });
  ensureSpace(doc, labelHeight + valueHeight + (layout.stacked ? 5 : 0));
  const y = doc.y;
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(9.4).fillColor("#6f7f99");
    drawTextAt(doc, label, left, y, {
      width: layout.stacked ? width : layout.labelWidth,
      lineGap: 3.2
    }, { bold: true, role: "sans" });
  });
  const valueY = layout.stacked ? y + labelHeight + 3 : y;
  withPdfFont(doc, { role: "body" }, () => {
    doc.fontSize(9.6).fillColor("#16243a").text(displayValue, layout.stacked ? left : left + layout.labelWidth, valueY, {
      width: layout.stacked ? width : width - layout.labelWidth,
      continued: false,
      indent: 0,
      lineGap: 3.4,
      link: link || undefined,
      underline: false
    });
  });
  doc.y = layout.stacked
    ? valueY + valueHeight
    : y + Math.max(labelHeight, valueHeight);
  resetCursorX(doc);
}

function renderTable(doc, rows, options = {}) {
  renderPdfTable(doc, rows, {
    cleanCell: cleanInlineMarkdown,
    fontSize: PDF_TYPOGRAPHY.table.bodyFontSize,
    headerFontSize: PDF_TYPOGRAPHY.table.headerFontSize,
    lineGap: PDF_TYPOGRAPHY.table.lineGap,
    minimumBodyRows: 2,
    splitWideColumns: true,
    theme: options.theme
  });
}

function renderWeightedTable(doc, rows, widthRatios, options = {}) {
  renderPdfTable(doc, rows, {
    ...options,
    widthRatios,
    cleanCell: cleanInlineMarkdown,
    splitWideColumns: false,
    minimumBodyRows: options.minimumBodyRows ?? 2
  });
}

function keyValueLayout(measuredLabelWidth, availableWidth) {
  const maxInlineLabelWidth = availableWidth * 0.3;
  const stacked = measuredLabelWidth > maxInlineLabelWidth;
  return {
    stacked,
    labelWidth: stacked
      ? availableWidth
      : Math.max(58, Math.min(maxInlineLabelWidth, measuredLabelWidth))
  };
}

function readableUrl(value = "") {
  const text = String(value || "").trim();
  try {
    const url = new URL(text);
    const domain = url.hostname.replace(/^www\./, "");
    const path = decodeURIComponent(url.pathname || "").replace(/\/+$/, "");
    const tail = path.split("/").filter(Boolean).at(-1) || "";
    return tail && tail.length <= 48 ? `${domain} / ${tail}` : domain;
  } catch {
    return text.length > 80 ? `${text.slice(0, 76)}...` : text;
  }
}

module.exports = {
  ensureSpace,
  resetCursorX,
  contentWidth,
  drawText,
  drawTextAt,
  renderKeyValueLine,
  renderTable,
  renderWeightedTable,
  keyValueLayout,
  readableUrl
};
