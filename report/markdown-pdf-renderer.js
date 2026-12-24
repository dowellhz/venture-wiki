"use strict";

const {
  FONT_ERROR_MESSAGE,
  resolveFontCandidates
} = require("./entry-pdf-fonts.js");
const { buildPdfDocument } = require("./pdf-core/pdf-document-factory.js");
const { renderPageDecorations } = require("./pdf-core/pdf-page-decoration.js");
const {
  renderMarkdownContent,
  cleanInlineMarkdown,
  headingFontSize,
  referenceDisplay,
  splitLeadingStrongText
} = require("./markdown-pdf-content-renderer.js");
const {
  parseMarkdownDocument,
  parseTextBlocks
} = require("./markdown-pdf-parser.js");
const {
  renderFinancingGrowthCharts,
  renderFinancingReportCharts
} = require("./entry-pdf-growth-chart-renderer.js");
const {
  renderWeeklyFinancingPdfTitle,
  shouldRenderWeeklyFinancingPdfTitle
} = require("./weekly-financing-pdf-title-renderer.js");

async function renderMarkdownPdf({
  document = {},
  markdown = "",
  profile = "research"
} = {}) {
  const fontCandidates = resolveFontCandidates();
  if (!fontCandidates.length) throw new Error(FONT_ERROR_MESSAGE);
  let lastError = null;
  for (const fontConfig of fontCandidates) {
    try {
      return await buildPdfBuffer({ document, markdown, fontConfig, profile });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error(FONT_ERROR_MESSAGE);
}

function buildPdfBuffer({
  document = {},
  markdown = "",
  fontConfig = null,
  profile = "research"
} = {}) {
  const title = String(document.title || "研究报告");
  return buildPdfDocument({
    fontConfig,
    profile,
    title,
    subject: String(document.subject || title),
    render: (doc, resolvedProfile) => {
      if (profile === "weeklyFinancing" && shouldRenderWeeklyFinancingPdfTitle(document, markdown)) {
        renderWeeklyFinancingPdfTitle(doc, document, resolvedProfile.theme);
      }
      renderFinancingReportCharts(doc, document.reportCharts);
      renderFinancingGrowthCharts(doc, document.financingGrowth);
      renderMarkdownContent(doc, markdown || `# ${title}`, {
        theme: resolvedProfile.theme
      });
    },
    decorate: (doc, resolvedProfile) => renderPageDecorations(doc, {
      title,
      footerText: resolvedProfile.footerText,
      generatedAt: document.generatedAt || document.updatedAt || document.createdAt || "",
      firstPageHeader: resolvedProfile.firstPageHeader,
      theme: resolvedProfile.theme
    })
  });
}

module.exports = {
  renderMarkdownPdf,
  __private: {
    cleanInlineMarkdown,
    headingFontSize,
    parseMarkdownDocument,
    parseTextBlocks,
    referenceDisplay,
    splitLeadingStrongText
  }
};
