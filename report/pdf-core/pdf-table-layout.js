"use strict";

const { setPdfFont, withPdfFont } = require("../entry-pdf-fonts.js");
const { PDF_THEME } = require("./pdf-theme.js");
const {
  contentWidth,
  ensureSpace,
  pageBottom
} = require("./pdf-pagination-policy.js");

function renderPdfTable(doc, inputRows = [], options = {}) {
  const rows = normalizeRows(inputRows, options.cleanCell);
  if (!rows.length || !rows[0].length) return;
  const groups = options.widthRatios || options.splitWideColumns === false
    ? [{ rows, columnIndexes: rows[0].map((_cell, index) => index) }]
    : splitWideTable(rows, options.maxColumns || 6);
  groups.forEach((group, groupIndex) => {
    renderTableGroup(doc, group.rows, remapOptions(options, group.columnIndexes));
    if (groupIndex < groups.length - 1) doc.moveDown(0.35);
  });
}

function renderTableGroup(doc, rows, options) {
  const theme = options.theme || PDF_THEME;
  const columnCount = Math.max(...rows.map((row) => row.length));
  const left = doc.page.margins.left;
  const availableWidth = contentWidth(doc);
  const ratios = normalizeRatios(
    options.widthRatios?.length ? options.widthRatios : inferColumnRatios(rows),
    columnCount
  );
  const columnWidths = ratios.map((ratio) => availableWidth * ratio);
  const alignments = options.alignments || inferColumnAlignments(rows);
  const padding = options.padding ?? 5;
  const bodyFontSize = options.fontSize ?? PDF_THEME.typography.table.bodyFontSize;
  const headerFontSize = options.headerFontSize ?? PDF_THEME.typography.table.headerFontSize;
  const lineGap = options.lineGap ?? PDF_THEME.typography.table.lineGap;
  const minRowHeight = options.minRowHeight ?? 22;
  const preparedRows = rows.map((row, rowIndex) => prepareRow(doc, row, {
    columnCount,
    columnWidths,
    padding,
    fontSize: rowIndex === 0 ? headerFontSize : bodyFontSize,
    lineGap,
    minRowHeight,
    isHeader: rowIndex === 0
  }));
  const header = preparedRows[0];
  const bodyRows = preparedRows.slice(1);
  const minimumBodyRows = Math.min(options.minimumBodyRows ?? 2, bodyRows.length);
  const startHeight = header.rowHeight
    + bodyRows.slice(0, minimumBodyRows).reduce((sum, row) => sum + row.rowHeight, 0)
    + 8;
  ensureSpace(doc, startHeight);
  drawPreparedRow(doc, header, {
    left,
    columnWidths,
    padding,
    fontSize: headerFontSize,
    lineGap,
    alignments,
    links: options.cellLinks?.[0],
    rowIndex: 0,
    theme
  });
  bodyRows.forEach((row, bodyIndex) => {
    if (doc.y + row.rowHeight + 8 > pageBottom(doc) && doc.y > doc.page.margins.top + 2) {
      doc.addPage();
      doc.x = doc.page.margins.left;
      drawPreparedRow(doc, header, {
        left,
        columnWidths,
        padding,
        fontSize: headerFontSize,
        lineGap,
        alignments,
        links: options.cellLinks?.[0],
        rowIndex: 0,
        theme
      });
    }
    drawPreparedRow(doc, row, {
      left,
      columnWidths,
      padding,
      fontSize: bodyFontSize,
      lineGap,
      alignments,
      links: options.cellLinks?.[bodyIndex + 1],
      rowIndex: bodyIndex + 1,
      theme
    });
  });
  doc.x = doc.page.margins.left;
  doc.moveDown(0.45);
}

function prepareRow(doc, row, {
  columnCount,
  columnWidths,
  padding,
  fontSize,
  lineGap,
  minRowHeight,
  isHeader
}) {
  const cells = Array.from({ length: columnCount }, (_, index) => String(row[index] || ""));
  setPdfFont(doc, { role: "sans", bold: isHeader });
  doc.fontSize(fontSize);
  const heights = cells.map((cell, columnIndex) => doc.heightOfString(cell || "-", {
    width: Math.max(12, columnWidths[columnIndex] - padding * 2),
    lineGap
  }));
  return {
    cells,
    isHeader,
    rowHeight: Math.max(minRowHeight, Math.max(...heights) + padding * 2)
  };
}

function drawPreparedRow(doc, row, {
  left,
  columnWidths,
  padding,
  fontSize,
  lineGap,
  alignments,
  links = [],
  rowIndex,
  theme = PDF_THEME
}) {
  const y = doc.y;
  let x = left;
  row.cells.forEach((cell, columnIndex) => {
    const columnWidth = columnWidths[columnIndex];
    const fill = row.isHeader
      ? theme.colors.headerFill
      : rowIndex % 2 === 0
        ? theme.colors.alternateFill
        : theme.colors.white;
    doc.save()
      .rect(x, y, columnWidth, row.rowHeight)
      .fillAndStroke(fill, theme.colors.border)
      .restore();
    withPdfFont(doc, { role: "sans", bold: row.isHeader }, () => {
      doc.fontSize(fontSize)
        .fillColor(row.isHeader ? theme.colors.muted : theme.colors.ink)
        .text(cell || "-", x + padding, y + padding, {
          width: Math.max(12, columnWidth - padding * 2),
          lineGap,
          align: alignments[columnIndex] || "left"
        });
    });
    const link = links?.[columnIndex];
    if (/^https?:\/\//i.test(String(link || ""))) {
      doc.link(x + padding, y + padding, Math.max(12, columnWidth - padding * 2), Math.max(10, row.rowHeight - padding * 2), link);
    }
    x += columnWidth;
  });
  doc.y = y + row.rowHeight;
  doc.x = doc.page.margins.left;
}

function normalizeRows(rows, cleanCell = null) {
  const normalized = (Array.isArray(rows) ? rows : [])
    .filter(Array.isArray)
    .map((row) => row.map((cell) => {
      const value = String(cell ?? "").trim();
      return cleanCell ? String(cleanCell(value) ?? "").trim() : value;
    }));
  if (!normalized.length) return [];
  const width = Math.max(...normalized.map((row) => row.length));
  return normalized.map((row) => Array.from({ length: width }, (_, index) => row[index] || ""));
}

function inferColumnRatios(rows = []) {
  const columnCount = Math.max(1, ...rows.map((row) => row.length));
  const raw = Array.from({ length: columnCount }, (_, columnIndex) => {
    const values = rows.map((row) => String(row[columnIndex] || "")).filter(Boolean);
    const header = values[0] || "";
    const body = values.slice(1);
    const averageUnits = body.length
      ? body.reduce((sum, value) => sum + displayUnits(value), 0) / body.length
      : displayUnits(header);
    let weight = Math.max(0.7, Math.min(2.4, Math.sqrt(Math.max(4, averageUnits)) / 2.4));
    if (isIndexHeader(header)) weight *= 0.55;
    else if (isDateHeader(header)) weight *= 0.75;
    else if (isNumericColumn(body)) weight *= 0.72;
    else if (isNarrativeHeader(header)) weight *= 1.35;
    if (columnIndex === 0 && columnCount >= 3) weight = Math.max(0.78, weight);
    return Math.max(0.48, weight);
  });
  return normalizeRatios(raw, columnCount);
}

function inferColumnAlignments(rows = []) {
  const columnCount = Math.max(1, ...rows.map((row) => row.length));
  return Array.from({ length: columnCount }, (_, columnIndex) => {
    const header = String(rows[0]?.[columnIndex] || "");
    const body = rows.slice(1).map((row) => String(row[columnIndex] || "")).filter(Boolean);
    if (isDateHeader(header)) return "center";
    if (isNumericColumn(body)) return "right";
    return "left";
  });
}

function splitWideTable(rows, maxColumns = 6) {
  const columnCount = rows[0]?.length || 0;
  if (columnCount <= maxColumns) {
    return [{ rows, columnIndexes: Array.from({ length: columnCount }, (_, index) => index) }];
  }
  const groups = [];
  const bodyWidth = Math.max(2, maxColumns - 1);
  for (let start = 1; start < columnCount; start += bodyWidth) {
    const columnIndexes = [0, ...Array.from(
      { length: Math.min(bodyWidth, columnCount - start) },
      (_unused, offset) => start + offset
    )];
    groups.push({
      columnIndexes,
      rows: rows.map((row) => columnIndexes.map((index) => row[index] || ""))
    });
  }
  return groups;
}

function remapOptions(options, columnIndexes) {
  if (!columnIndexes?.length) return options;
  return {
    ...options,
    widthRatios: options.widthRatios
      ? columnIndexes.map((index) => options.widthRatios[index] || 1)
      : null,
    alignments: options.alignments
      ? columnIndexes.map((index) => options.alignments[index] || "left")
      : null,
    cellLinks: options.cellLinks?.map((row) => columnIndexes.map((index) => row?.[index] || ""))
  };
}

function normalizeRatios(ratios = [], columnCount = 1) {
  const values = Array.from({ length: columnCount }, (_, index) => Math.max(0.05, Number(ratios[index]) || 1));
  const total = values.reduce((sum, value) => sum + value, 0) || columnCount;
  return values.map((value) => value / total);
}

function displayUnits(value = "") {
  return Array.from(String(value || "")).reduce((sum, char) => (
    sum + (/[\u3400-\u9fff]/.test(char) ? 2 : 1)
  ), 0);
}

function isNumericValue(value = "") {
  return /^[≈约]?[-+]?(?:\d[\d,.]*)(?:\s*(?:%|亿元|万元|亿美元|万美元|人民币|美元|港元|元|人|家|台|颗|股|倍))?$/i
    .test(String(value || "").trim());
}

function isNumericColumn(values = []) {
  if (!values.length) return false;
  return values.filter(isNumericValue).length / values.length >= 0.6;
}

function isIndexHeader(value = "") {
  return /^(?:编号|序号|No\.?|ID)$/i.test(String(value || "").trim());
}

function isDateHeader(value = "") {
  return /(?:日期|时间|年份|期间|季度|月份|轮次)/.test(String(value || ""));
}

function isNarrativeHeader(value = "") {
  return /(?:说明|描述|内容|结论|观点|风险|证据|进展|业务|产品|来源|备注|摘要|分析)/.test(String(value || ""));
}

module.exports = {
  renderPdfTable,
  normalizeRows,
  inferColumnRatios,
  inferColumnAlignments,
  splitWideTable,
  isNumericValue
};
