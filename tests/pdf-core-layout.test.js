"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { resolveFontCandidates } = require("../report/entry-pdf-fonts.js");
const { buildPdfDocument } = require("../report/pdf-core/pdf-document-factory.js");
const { renderPageDecorations } = require("../report/pdf-core/pdf-page-decoration.js");
const {
  shouldStartNewPage,
  minimumBlockHeight,
  ensureBlockWithFollower
} = require("../report/pdf-core/pdf-pagination-policy.js");
const {
  inferColumnRatios,
  inferColumnAlignments,
  splitWideTable,
  isNumericValue
} = require("../report/pdf-core/pdf-table-layout.js");
const {
  inspectPdfBuffer,
  assertValidPdfBuffer
} = require("../report/pdf-core/pdf-render-inspector.js");
const {
  PDF_THEME,
  MEETING_PREP_PDF_THEME,
  resolvePdfProfile
} = require("../report/pdf-core/pdf-theme.js");

test("pdf core resolves stable document profiles and shared typography", () => {
  assert.equal(resolvePdfProfile("entry").margin, 48);
  assert.equal(resolvePdfProfile("legal").footerText, "Enterprise Wiki Legal");
  assert.equal(PDF_THEME.typography.body.fontSize, 10.8);
  assert.equal(resolvePdfProfile("meetingPrep").theme, MEETING_PREP_PDF_THEME);
  assert.equal(resolvePdfProfile("meetingPrep").theme.colors.heading, "#8a402e");
  assert.equal(resolvePdfProfile("meetingPrep").theme.colors.white, "#fdfcf9");
  assert.equal(resolvePdfProfile("meetingPrep").theme.bodyFontRole, "sans");
});

test("pdf pagination starts a new page only when a movable block cannot fit", () => {
  assert.equal(shouldStartNewPage({
    cursorY: 700,
    top: 50,
    bottom: 790,
    requiredHeight: 100
  }), true);
  assert.equal(shouldStartNewPage({
    cursorY: 52,
    top: 50,
    bottom: 790,
    requiredHeight: 900
  }), false);
  assert.ok(minimumBlockHeight({ type: "table" }) > minimumBlockHeight({ type: "paragraph" }));
});

test("pdf pagination keeps two consecutive list items with their heading", () => {
  let addedPages = 0;
  const doc = {
    y: 690,
    page: {
      height: 800,
      margins: { top: 50, bottom: 50, left: 50 }
    },
    addPage() {
      addedPages += 1;
      this.y = this.page.margins.top;
    },
    x: 50
  };
  ensureBlockWithFollower(
    doc,
    { type: "heading", level: 2 },
    { type: "list" },
    { type: "list" }
  );
  assert.equal(addedPages, 1);
});

test("pdf table policy gives narrative columns more space and aligns numeric columns", () => {
  const rows = [
    ["编号", "公司", "融资金额", "风险与问题"],
    ["1", "甲公司", "1.2亿元", "客户集中度较高，需要持续核验续约情况。"],
    ["2", "乙公司", "8000万元", "商业化仍处于早期阶段。"]
  ];
  const ratios = inferColumnRatios(rows);
  const alignments = inferColumnAlignments(rows);
  assert.equal(Math.round(ratios.reduce((sum, value) => sum + value, 0) * 1000), 1000);
  assert.ok(ratios[3] > ratios[0]);
  assert.equal(alignments[2], "right");
  assert.equal(isNumericValue("1.2亿元"), true);
});

test("pdf table policy splits very wide tables while repeating the identity column", () => {
  const rows = [
    ["指标", "2020", "2021", "2022", "2023", "2024", "2025"],
    ["收入", "1", "2", "3", "4", "5", "6"]
  ];
  const groups = splitWideTable(rows, 5);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map((group) => group.rows[0][0]), ["指标", "指标"]);
  assert.ok(groups.every((group) => group.rows[0].length <= 5));
});

test("pdf document factory produces decorated multi-page CJK output", async () => {
  const fontConfig = resolveFontCandidates()[0];
  const buffer = await buildPdfDocument({
    fontConfig,
    profile: "research",
    title: "共享 PDF 基础层",
    render: (doc) => {
      doc.fontSize(12).text("第一页正文");
      doc.addPage();
      doc.fontSize(12).text("第二页正文");
    },
    decorate: (doc, profile) => renderPageDecorations(doc, {
      title: "共享 PDF 基础层",
      footerText: profile.footerText
    })
  });
  const inspection = assertValidPdfBuffer(buffer);
  assert.equal(inspection.pageCount, 2);
  assert.equal(inspection.hasCjkSans, true);
  assert.equal(inspectPdfBuffer(Buffer.from("broken")).ok, false);
});
