"use strict";

const { withPdfFont } = require("./entry-pdf-fonts.js");
const { contentWidth, ensureSpace } = require("./pdf-core/pdf-pagination-policy.js");

function renderWeeklyFinancingPdfTitle(doc, document = {}, theme = {}) {
  const title = String(document.title || "投融资周报").trim() || "投融资周报";
  const subtitle = resolveSubtitle(document);
  ensureSpace(doc, subtitle ? 78 : 58);
  const x = doc.page.margins.left;
  const width = contentWidth(doc);
  withPdfFont(doc, { role: "sans", bold: true }, () => {
    doc.fontSize(23).fillColor(theme.colors?.heading || "#10203a").text(title, x, doc.y, {
      width,
      lineGap: 3
    });
  });
  const ruleY = doc.y + 4;
  doc.save()
    .strokeColor(theme.colors?.accent || "#d79a00")
    .lineWidth(2.4)
    .moveTo(x, ruleY)
    .lineTo(x + 104, ruleY)
    .stroke()
    .restore();
  doc.y = ruleY + 9;
  if (subtitle) withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(9).fillColor(theme.colors?.muted || "#64748b").text(subtitle, x, doc.y, {
      width,
      lineGap: 3
    });
  });
  doc.moveDown(0.7);
}

function shouldRenderWeeklyFinancingPdfTitle(document = {}, markdown = "") {
  const title = normalizeHeadingText(document.title);
  const firstHeading = String(markdown || "").match(/^#{1,6}\s+(.+)$/m)?.[1] || "";
  return Boolean(title) && normalizeHeadingText(firstHeading) !== title;
}

function normalizeHeadingText(value = "") {
  return String(value || "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function resolveSubtitle(document = {}) {
  const window = document.window || document.dateWindow || document.weeklyFinancing?.window || {};
  const from = String(window.from || document.from || "").trim();
  const to = String(window.to || document.to || "").trim();
  if (from && to) return `统计周期 ${from} 至 ${to}`;
  return "";
}

module.exports = {
  renderWeeklyFinancingPdfTitle,
  resolveSubtitle,
  shouldRenderWeeklyFinancingPdfTitle
};
