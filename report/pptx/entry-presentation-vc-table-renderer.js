"use strict";

const { VC_PRESENTATION_THEME } = require("./presentation-vc-theme.js");
const {
  addVcContentSlide,
  addVcTakeaway,
  vcTakeawayLayout
} = require("./entry-presentation-vc-renderer-support.js");
const {
  buildVcTableLayout
} = require("./entry-presentation-vc-table-layout.js");

const VC_TABLE_PALETTE = VC_PRESENTATION_THEME.components.table;

function renderVcTable(presentation, slidePlan, plan) {
  const { slide, contentY } = addVcContentSlide(presentation, slidePlan, plan);
  const { fonts } = VC_PRESENTATION_THEME;
  const headerLabels = (slidePlan.headers || []).slice(0, 5).map((value) => String(value || ""));
  const bodyRows = (slidePlan.rows || []).slice(0, 10).map((row) => (
    headerLabels.map((_header, index) => String(row?.[index] || "-"))
  ));
  const tableY = contentY + 0.18;
  const takeawayLayout = vcTakeawayLayout(slidePlan.takeaway);
  const maxHeight = slidePlan.takeaway
    ? Math.max(3.1, 6.84 - tableY - 0.18 - takeawayLayout.height)
    : 4.88;
  const layout = buildVcTableLayout(headerLabels, bodyRows, { maxHeight });
  const headers = headerLabels.map((text, index) => ({
    text,
    options: {
      bold: true,
      color: VC_TABLE_PALETTE.headerText,
      fill: VC_TABLE_PALETTE.headerFill,
      align: tableCellAlignment(text, index, true),
      valign: "middle"
    }
  }));
  const rankingLayout = slidePlan.resolvedLayout?.layoutId === "table-ranking";
  const matrixLayout = slidePlan.resolvedLayout?.layoutId === "table-matrix";
  const rows = bodyRows.map((row, rowIndex) => row.map((text, index) => ({
    text,
    options: {
      bold: index === 0 || (rankingLayout && rowIndex === 0),
      color: VC_TABLE_PALETTE.bodyText,
      fill: rankingLayout && rowIndex === 0
        ? VC_PRESENTATION_THEME.colors.paleOrange
        : rowIndex % 2 ? VC_TABLE_PALETTE.alternateRowFill : VC_TABLE_PALETTE.primaryRowFill,
      align: matrixLayout ? "center" : tableCellAlignment(headerLabels[index], index, false),
      valign: "middle",
      fit: "shrink"
    }
  })));
  slide.addShape(presentation.ShapeType.line, {
    x: 0.82,
    y: tableY - 0.08,
    w: 11.68,
    h: 0,
    line: { color: VC_TABLE_PALETTE.accent, width: 2.2 }
  });
  slide.addTable([headers, ...rows], {
    x: 0.82,
    y: tableY,
    w: 11.68,
    h: layout.totalHeight,
    fontFace: fonts.body,
    fontSize: layout.fontSize,
    color: VC_TABLE_PALETTE.bodyText,
    border: { type: "solid", color: VC_TABLE_PALETTE.border, pt: 0.55 },
    colW: layout.columnWidths,
    margin: 0.07,
    rowH: [layout.headerHeight, ...layout.rowHeights],
    autoFit: false,
    breakLine: false,
    valign: "middle"
  });
  addVcTakeaway(
    slide,
    slidePlan.takeaway,
    tableY + layout.totalHeight + 0.18,
    takeawayLayout
  );
  return slide;
}

function tableCellAlignment(header, index, isHeader) {
  if (isHeader) return "center";
  if (index === 0) return "left";
  if (/轮次|阶段/.test(String(header || ""))) return "center";
  if (/排名|序号|编号|金额|事件数|数量|占比|比例|均值/.test(String(header || ""))) return "right";
  return "left";
}

module.exports = {
  VC_TABLE_PALETTE,
  renderVcTable,
  tableCellAlignment
};
