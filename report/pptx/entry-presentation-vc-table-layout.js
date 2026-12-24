"use strict";

const DEFAULT_TABLE_WIDTH = 11.68;
const DEFAULT_TABLE_FONT_SIZE = 16;
const DEFAULT_TABLE_MAX_HEIGHT = 4.88;
const TABLE_HEADER_HEIGHT = 0.55;

function buildVcTableLayout(headers = [], rows = [], options = {}) {
  const fontSize = options.fontSize || DEFAULT_TABLE_FONT_SIZE;
  const maxHeight = options.maxHeight || DEFAULT_TABLE_MAX_HEIGHT;
  const columnWidths = vcTableColumnWidths(headers, rows, options.totalWidth || DEFAULT_TABLE_WIDTH);
  const desiredRowHeights = rows.map((row) => estimateVcTableRowHeight(row, columnWidths, fontSize));
  const expandedRowHeights = expandSparseVcTableRowHeights(desiredRowHeights);
  const rowHeights = fitVcTableRowHeights(expandedRowHeights, maxHeight - TABLE_HEADER_HEIGHT);
  return {
    columnWidths,
    fontSize,
    headerHeight: TABLE_HEADER_HEIGHT,
    rowHeights,
    totalHeight: TABLE_HEADER_HEIGHT + rowHeights.reduce((sum, height) => sum + height, 0)
  };
}

function expandSparseVcTableRowHeights(rowHeights = []) {
  const minimum = {
    1: 1,
    2: 0.85,
    3: 0.8,
    4: 0.7,
    5: 0.63
  }[rowHeights.length] || 0;
  return minimum ? rowHeights.map((height) => Math.max(minimum, height)) : rowHeights;
}

function paginateVcTableRows(headers = [], rows = [], options = {}) {
  const maximumRows = Math.max(1, options.maximumRows || 10);
  const maxHeight = options.maxHeight || DEFAULT_TABLE_MAX_HEIGHT;
  const fontSize = options.fontSize || DEFAULT_TABLE_FONT_SIZE;
  const columnWidths = vcTableColumnWidths(headers, rows, options.totalWidth || DEFAULT_TABLE_WIDTH);
  const pages = [];
  let page = [];
  let pageHeight = TABLE_HEADER_HEIGHT;
  for (const row of rows) {
    const rowHeight = estimateVcTableRowHeight(row, columnWidths, fontSize);
    if (page.length && (page.length >= maximumRows || pageHeight + rowHeight > maxHeight)) {
      pages.push(page);
      page = [];
      pageHeight = TABLE_HEADER_HEIGHT;
    }
    page.push(row);
    pageHeight += rowHeight;
  }
  if (page.length) pages.push(page);
  rebalanceSingleRowContinuation(pages);
  return pages;
}

function vcTableColumnWidths(headers = [], rows = [], totalWidth = DEFAULT_TABLE_WIDTH) {
  const profiles = headers.map((header, index) => columnProfile(header, rows.map((row) => row?.[index])));
  const minimumTotal = profiles.reduce((sum, profile) => sum + profile.minimum, 0);
  const safeMinimums = minimumTotal > totalWidth
    ? profiles.map((profile) => profile.minimum * totalWidth / minimumTotal)
    : profiles.map((profile) => profile.minimum);
  const remaining = Math.max(0, totalWidth - safeMinimums.reduce((sum, width) => sum + width, 0));
  const demands = profiles.map((profile, index) => Math.max(0.05, profile.ideal - safeMinimums[index]));
  const demandTotal = demands.reduce((sum, value) => sum + value, 0);
  const widths = safeMinimums.map((minimum, index) => minimum + remaining * demands[index] / demandTotal);
  const rounded = widths.map((width) => Number(width.toFixed(2)));
  const delta = Number((totalWidth - rounded.reduce((sum, width) => sum + width, 0)).toFixed(2));
  rounded[rounded.length - 1] = Number(((rounded.at(-1) || 0) + delta).toFixed(2));
  return rounded;
}

function columnProfile(header, values = []) {
  const label = String(header || "").trim();
  const maximumUnits = Math.max(textWidthUnits(label), ...values.map(textWidthUnits));
  if (/排名|序号|编号/.test(label)) return { minimum: 0.72, ideal: 0.82 };
  if (/轮次|阶段/.test(label)) return { minimum: 1.2, ideal: Math.min(1.8, 1.1 + maximumUnits * 0.055) };
  if (/金额|事件数|数量|占比|比例|均值/.test(label)) {
    return { minimum: 1.45, ideal: Math.min(2.25, 1.25 + maximumUnits * 0.06) };
  }
  if (/披露信息|风险|说明|解读|方向|业务|产品|观点|备注/.test(label)) {
    return { minimum: 2.75, ideal: Math.min(5.6, 2.1 + maximumUnits * 0.085) };
  }
  if (/公司|机构|赛道|维度|地区|领域/.test(label)) {
    return { minimum: 1.75, ideal: Math.min(3.25, 1.45 + maximumUnits * 0.075) };
  }
  return { minimum: 1.35, ideal: Math.min(3.8, 1.2 + maximumUnits * 0.075) };
}

function estimateVcTableRowHeight(row = [], columnWidths = [], fontSize = DEFAULT_TABLE_FONT_SIZE) {
  const maximumLines = row.reduce((lines, cell, index) => {
    const usableWidth = Math.max(0.35, (columnWidths[index] || 1.5) - 0.16);
    const lineCapacity = usableWidth * 72 / fontSize;
    return Math.max(lines, Math.ceil(textWidthUnits(cell) / Math.max(1, lineCapacity)));
  }, 1);
  return Number(Math.min(1.12, Math.max(0.43, 0.14 + maximumLines * 0.29)).toFixed(2));
}

function fitVcTableRowHeights(rowHeights, availableHeight) {
  const desiredTotal = rowHeights.reduce((sum, height) => sum + height, 0);
  if (desiredTotal <= availableHeight) return rowHeights;
  const minimum = 0.4;
  const reducible = rowHeights.reduce((sum, height) => sum + Math.max(0, height - minimum), 0);
  const overflow = desiredTotal - availableHeight;
  if (!reducible) return rowHeights;
  return rowHeights.map((height) => Number(Math.max(minimum, height - overflow * Math.max(0, height - minimum) / reducible).toFixed(2)));
}

function rebalanceSingleRowContinuation(pages) {
  if (pages.length < 2) return;
  const last = pages.at(-1);
  const previous = pages.at(-2);
  if (last.length === 1 && previous.length >= 4) last.unshift(previous.pop());
}

function textWidthUnits(value = "") {
  return Array.from(String(value || "")).reduce((total, character) => {
    if (/\s/.test(character)) return total + 0.32;
    return total + (character.codePointAt(0) > 0xff ? 1 : 0.56);
  }, 0);
}

module.exports = {
  DEFAULT_TABLE_FONT_SIZE,
  DEFAULT_TABLE_MAX_HEIGHT,
  DEFAULT_TABLE_WIDTH,
  TABLE_HEADER_HEIGHT,
  buildVcTableLayout,
  expandSparseVcTableRowHeights,
  paginateVcTableRows,
  vcTableColumnWidths
};
