const { Result } = require("../shared/result.js");
const { setPdfFont, withPdfFont } = require("./entry-pdf-fonts.js");
const { cleanText } = require("./entry-pdf-markdown.js");
const {
  ensureSpace,
  contentWidth,
  drawText,
  resetCursorX
} = require("./entry-pdf-layout.js");
const { buildPdfDocument } = require("./pdf-core/pdf-document-factory.js");
const { renderPageDecorations } = require("./pdf-core/pdf-page-decoration.js");
const { PDF_THEME } = require("./pdf-core/pdf-theme.js");
const {
  isMarkdownReportEntry,
  isDuplicateIntro,
  isHiddenPersonCompanyTemplateIntro,
  personIntroText
} = require("./entry-pdf-entry-rules.js");
const {
  shouldRenderPdfSections,
  visibleOrderedSections,
  renderSection,
  renderSectionGroupHeading,
  renderHeading
} = require("./entry-pdf-section-renderer.js");
const { buildCompanyDetailSectionBlocks } = require("../shared/company-detail-section-order.js");
const {
  buildPdfSourceRows,
  renderSourceReferenceTable
} = require("./entry-pdf-source-references.js");
const {
  renderFinancingGrowthCharts,
  renderFinancingReportCharts
} = require("./entry-pdf-growth-chart-renderer.js");

async function buildPdfBufferWithFonts(entry, state, fontCandidates) {
  let lastError = "";
  for (const fontConfig of fontCandidates) {
    try {
      const buffer = await buildPdfBuffer(entry, state, fontConfig);
      return { ok: true, buffer, font: fontConfig.regular };
    } catch (error) {
      lastError = error?.message || String(error || "");
    }
  }
  return Result.fail(lastError);
}

function buildPdfBuffer(entry, state, fontConfig) {
  return buildPdfDocument({
    fontConfig,
    profile: "entry",
    title: entry.title || "企业知识库",
    subject: entry.type || entry.title || "企业知识库",
    render: (doc) => renderEntry(doc, entry, state),
    decorate: (doc, profile) => renderPageDecorations(doc, {
      title: entry.title || "企业知识库",
      footerText: profile.footerText,
      generatedAt: entry.updatedAt || entry.createdAt || "",
      firstPageHeader: profile.firstPageHeader
    })
  });
}

function renderEntry(doc, entry, state) {
  ensureSpace(doc, 84);
  doc.fontSize(isMarkdownReportEntry(entry) ? 18 : 22).fillColor(PDF_THEME.colors.heading);
  drawText(doc, entry.title || "未命名条目", { lineGap: 4 }, { bold: true });
  drawTitleRule(doc);
  if (entry.summary) {
    doc.moveDown(0.45);
    renderSummaryCard(doc, cleanText(entry.summary));
  }
  doc.moveDown(0.65);

  renderFinancingReportCharts(doc, entry.reportCharts);
  renderFinancingGrowthCharts(doc, entry.financingGrowth);

  const entryBody = entry.type === "人物" ? personIntroText(entry) : cleanText(entry.companyIntro || "");
  if (entryBody && !isDuplicateIntro(entryBody, entry.sections) && !isHiddenPersonCompanyTemplateIntro(entry)) {
    renderSection(doc, entry.type === "公司" ? "公司介绍" : (entry.type === "人物" ? "人物档案" : "正文"), entryBody);
  }

  if (shouldRenderPdfSections(entry)) {
    const sections = visibleOrderedSections(entry);
    const blocks = entry.type === "公司"
      ? buildCompanyDetailSectionBlocks(sections)
      : sections.map((sectionEntry) => ({ kind: "section", entry: sectionEntry }));
    for (const block of blocks) {
      if (block.kind === "group") renderSectionGroupHeading(doc, block.title);
      else renderSection(doc, block.entry[0], block.entry[1], entry);
    }
  }

  renderSourceReferences(doc, entry, state);
}

function drawTitleRule(doc) {
  const y = doc.y + 3;
  doc.save()
    .strokeColor(PDF_THEME.colors.accent)
    .lineWidth(2)
    .moveTo(doc.page.margins.left, y)
    .lineTo(doc.page.margins.left + 88, y)
    .stroke()
    .restore();
  doc.y = y + 8;
  resetCursorX(doc);
}

function renderSummaryCard(doc, summary) {
  if (!summary) return;
  const width = contentWidth(doc);
  setPdfFont(doc, { role: "body" });
  doc.fontSize(10.2);
  const textHeight = doc.heightOfString(summary, {
    width: width - 24,
    lineGap: 4
  });
  const height = Math.max(42, textHeight + 22);
  ensureSpace(doc, height + 4);
  const x = doc.page.margins.left;
  const y = doc.y;
  doc.save()
    .roundedRect(x, y, width, height, 4)
    .fillAndStroke("#f6f9fd", PDF_THEME.colors.border)
    .restore();
  withPdfFont(doc, { role: "body" }, () => {
    doc.fontSize(10.2).fillColor("#34425a").text(summary, x + 12, y + 10, {
      width: width - 24,
      lineGap: 4
    });
  });
  doc.y = y + height;
  resetCursorX(doc);
}

function renderSourceReferences(doc, entry, state) {
  if (isMarkdownReportEntry(entry)) return;
  const sources = (entry.sourceIds || []).map((id) => (state.sources || []).find((source) => source.id === id)).filter(Boolean);
  const rows = buildPdfSourceRows(sources, entry, state);
  if (!rows.length) return;
  ensureSpace(doc, rows.length <= 2 ? 82 : 116);
  renderHeading(doc, "引用来源");
  renderSourceReferenceTable(doc, rows);
  resetCursorX(doc);
}

module.exports = {
  buildPdfBufferWithFonts,
  buildPdfBuffer,
  renderEntry,
  renderSourceReferences
};
