"use strict";

const { withPdfFont } = require("../entry-pdf-fonts.js");
const { PDF_THEME } = require("./pdf-theme.js");
const { contentWidth } = require("./pdf-pagination-policy.js");

function paintPageBackground(doc, theme = PDF_THEME) {
  doc.save()
    .rect(0, 0, doc.page.width, doc.page.height)
    .fill(theme.colors.white)
    .restore();
}

function renderPageDecorations(doc, {
  title = "研究报告",
  footerText = "",
  generatedAt = "",
  firstPageHeader = false,
  theme = PDF_THEME
} = {}) {
  const range = doc.bufferedPageRange();
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    if (firstPageHeader || index !== range.start) renderPageHeader(doc, title, theme);
    renderPageFooter(doc, {
      footerText,
      generatedAt,
      pageNumber: index - range.start + 1,
      pageCount: range.count,
      theme
    });
  }
  return range.count;
}

function renderPageHeader(doc, title = "研究报告", theme = PDF_THEME) {
  const headerY = Math.max(24, doc.page.margins.top - 27);
  const width = contentWidth(doc);
  doc.save()
    .strokeColor(theme.colors.border)
    .lineWidth(0.8)
    .moveTo(doc.page.margins.left, headerY + 16)
    .lineTo(doc.page.width - doc.page.margins.right, headerY + 16)
    .stroke()
    .restore();
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(7.6).fillColor(theme.colors.subtle).text(shortHeaderTitle(title), doc.page.margins.left, headerY, {
      width,
      height: 10,
      ellipsis: true,
      lineBreak: false
    });
  });
}

function renderPageFooter(doc, {
  footerText = "",
  generatedAt = "",
  pageNumber = 1,
  pageCount = 1,
  theme = PDF_THEME
} = {}) {
  const width = contentWidth(doc);
  const footerY = doc.page.height - doc.page.margins.bottom + 18;
  const meta = formatFooterDate(generatedAt);
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(7.4).fillColor(theme.colors.subtle);
    if (footerText) {
      doc.text(String(footerText).slice(0, 44), doc.page.margins.left, footerY, {
        width: width * 0.4,
        height: 10,
        lineBreak: false,
        ellipsis: true
      });
    }
    doc.text(`${pageNumber} / ${pageCount}`, doc.page.margins.left, footerY, {
      align: "center",
      width,
      height: 10,
      lineBreak: false
    });
    if (meta) {
      doc.text(meta, doc.page.margins.left + width * 0.6, footerY, {
        align: "right",
        width: width * 0.4,
        height: 10,
        lineBreak: false
      });
    }
  });
}

function shortHeaderTitle(value = "") {
  return String(value || "研究报告")
    .replace(/（[^）]+）/g, "")
    .replace(/\([^)]{1,80}\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "研究报告";
}

function formatFooterDate(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : text.slice(0, 16);
}

module.exports = {
  paintPageBackground,
  renderPageDecorations,
  renderPageHeader,
  renderPageFooter,
  shortHeaderTitle,
  formatFooterDate
};
