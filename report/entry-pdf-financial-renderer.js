const { cleanInlineMarkdown } = require("./entry-pdf-markdown.js");
const { GENERIC_FINANCIAL_TABLE_TITLES } = require("./entry-pdf-constants.js");
const {
  ensureSpace,
  resetCursorX,
  contentWidth,
  drawTextAt,
  renderWeightedTable
} = require("./entry-pdf-layout.js");
const { PDF_TYPOGRAPHY } = require("./entry-pdf-typography.js");

function hasFinancialDataStructure(structure) {
  return structure?.kind === "financialData" && Array.isArray(structure.tables) && structure.tables.some((table) => (
    Array.isArray(table?.headers) && table.headers.length && Array.isArray(table?.rows) && table.rows.length
  ));
}

function renderFinancialDataStructure(doc, structure, sectionTitle = "") {
  for (const table of structure.tables || []) {
    const headers = (table.headers || []).map(cleanInlineMarkdown).filter(Boolean);
    const rows = (table.rows || []).map((row) => normalizeStructuredRow(row, headers.length)).filter((row) => row.some(Boolean));
    if (!headers.length || !rows.length) continue;
    ensureSpace(doc, estimateTableStartHeight(headers, Boolean(pdfTableTitle(table.title, sectionTitle))));
    renderPdfSubheading(doc, pdfTableTitle(table.title, sectionTitle));
    if (headers.length > 6) renderWideFinancialTable(doc, headers, rows);
    else renderFinancialTable(doc, headers, rows);
    renderFinancialNotes(doc, table.notes || []);
  }
}

function estimateFinancialDataStartHeight(structure) {
  const firstTable = (structure?.tables || []).find((table) => (
    Array.isArray(table?.headers) && table.headers.length
    && Array.isArray(table?.rows) && table.rows.length
  ));
  if (!firstTable) return 82;
  const headers = (firstTable.headers || []).map(cleanInlineMarkdown).filter(Boolean);
  return estimateTableStartHeight(headers, Boolean(pdfTableTitle(firstTable.title)));
}

function estimateTableStartHeight(headers, hasTitle) {
  const titleHeight = hasTitle ? 24 : 0;
  if (headers.length <= 6) return titleHeight + 84;
  return titleHeight + estimateWideGroupHeight(headers);
}

function estimateWideGroupHeight(headers) {
  const pairCount = Math.max(0, headers.length - 1);
  return 28 + Math.min(240, (pairCount + 1) * 20 + 12);
}

function pdfTableTitle(title, sectionTitle = "") {
  const value = cleanInlineMarkdown(title);
  if (!value) return "";
  if (value === sectionTitle) return "";
  if (GENERIC_FINANCIAL_TABLE_TITLES.has(value)) return "";
  return value;
}

function normalizeStructuredRow(row, width) {
  const cells = Array.isArray(row) ? row : [];
  return Array.from({ length: width }, (_, index) => cleanInlineMarkdown(cells[index] || ""));
}

function renderPdfSubheading(doc, title) {
  if (!title) return;
  ensureSpace(doc, 22);
  resetCursorX(doc);
  doc.fontSize(10.5).fillColor("#10203a");
  drawTextAt(doc, cleanInlineMarkdown(title), doc.page.margins.left, doc.y, { width: contentWidth(doc), lineGap: 3 }, { bold: true });
  doc.moveDown(0.25);
}

function renderFinancialTable(doc, headers, rows) {
  const firstRatio = headers.length >= 5 ? 0.26 : 0.32;
  const restRatio = (1 - firstRatio) / Math.max(1, headers.length - 1);
  const widths = headers.map((_header, index) => index === 0 ? firstRatio : restRatio);
  renderWeightedTable(doc, [headers, ...rows], widths, {
    fontSize: PDF_TYPOGRAPHY.financialTable.bodyFontSize,
    headerFontSize: PDF_TYPOGRAPHY.financialTable.headerFontSize,
    lineGap: PDF_TYPOGRAPHY.financialTable.lineGap,
    minRowHeight: 24,
    padding: 4
  });
}

function renderWideFinancialTable(doc, headers, rows) {
  for (const row of rows) {
    const label = row[0] || headers[0] || "指标";
    const pairs = headers.slice(1).map((header, index) => [header, row[index + 1] || "-"]);
    const estimatedGroupHeight = estimateWideGroupHeight(headers);
    ensureSpace(doc, estimatedGroupHeight);
    resetCursorX(doc);
    doc.fontSize(9).fillColor("#10203a");
    drawTextAt(doc, label, doc.page.margins.left, doc.y, { width: contentWidth(doc), lineGap: 2 }, { bold: true });
    doc.moveDown(0.15);
    renderWeightedTable(doc, [["期间/指标", "数值"], ...pairs], [0.58, 0.42], {
      fontSize: PDF_TYPOGRAPHY.financialTable.bodyFontSize,
      headerFontSize: PDF_TYPOGRAPHY.financialTable.headerFontSize,
      lineGap: PDF_TYPOGRAPHY.financialTable.lineGap,
      minRowHeight: 20,
      padding: 4
    });
    doc.moveDown(0.1);
  }
}

function renderFinancialNotes(doc, notes) {
  const cleanNotes = (Array.isArray(notes) ? notes : []).map(cleanInlineMarkdown).filter(Boolean);
  for (const note of cleanNotes) {
    ensureSpace(doc, Math.min(60, doc.heightOfString(note, { width: contentWidth(doc), lineGap: 2 }) + 8));
    resetCursorX(doc);
    doc.fontSize(8).fillColor("#6f7f99").text(`注：${note.replace(/^注[:：]\s*/, "")}`, doc.page.margins.left, doc.y, {
      width: contentWidth(doc),
      lineGap: 2
    });
    doc.moveDown(0.35);
  }
}

module.exports = {
  hasFinancialDataStructure,
  renderFinancialDataStructure,
  estimateFinancialDataStartHeight
};
