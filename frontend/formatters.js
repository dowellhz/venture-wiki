(function initWikiFormatters(global) {
  const htmlTextFormatters = global.WikiHtmlTextFormatters || {};
  const markdownFormatters = global.WikiMarkdownFormatters || {};
  const financialDataFormatters = global.WikiFinancialDataFormatters || {};
  const financingHistoryFormatters = global.WikiFinancingHistoryFormatters || {};
  const periodRowFormatters = global.WikiPeriodRowFormatters || {};
  const {
    formatCitations, excerpt, normalizeDisplayText, splitDisplayBlock, formatEditorText,
    normalizeEditorLine, buildEditorParagraphs, isShortEditorHeading, restoreMarkdownBreaks,
    decodeHtmlEntitiesDeep, decodeHtmlEntities, stripNoiseTokens, normalizeHttpUrl,
    splitIntroParagraphs, escapeHtml
  } = htmlTextFormatters;
  const {
    formatRichText, formatMarkdownDocument, formatCompactMarkdownTable,
    isMarkdownTableBlock, isMarkdownTableLine, isCompactMarkdownTableBlock, formatMarkdownTable,
    parseTableCells, tableCell, formatInlineMarkdown, formatMarkdownBlock, formatLinkFieldValue, isWebsiteLinkField,
    formatMarkdownImage
  } = markdownFormatters;
  const {
    formatFinancialDataText, parseFinancialDataStructure, formatFinancialDataStructure,
    extractFinancialRows, removeFinancialRowsText
  } = financialDataFormatters;
  const {
    formatFinancingDataStructure, formatFinancingHistoryText, extractFinancingRows,
    parseFinancingRow, removeFinancingRowsText
  } = financingHistoryFormatters;
  const { sortRowsByPeriod, periodSortKey } = periodRowFormatters;

  function formatIntroParagraphs(text) {
    const structured = formatStructuredCompanyIntro(text);
    if (structured) return structured;
    return formatRichText(text, { intro: true });
  }

  const structuredCompanyIntroFormatter = global.WikiCompanyIntroFormatter.create({
    normalizeDisplayText,
    restoreMarkdownBreaks,
    isMarkdownTableLine
  });

  function formatStructuredCompanyIntro(text) {
    const blocks = parseStructuredCompanyIntro(text);
    if (!blocks.length) return "";
    return `<div class="company-intro-structured">${blocks.map((block) => `
      <section class="company-intro-block">
        <h4>${escapeHtml(displayCompanyIntroHeading(block.heading))}</h4>
        <dl>
          ${block.fields.map((field) => `
            <div class="company-intro-field ${field.label === "内容" ? "company-intro-field-plain" : ""}">
              ${field.label === "内容" ? "" : `<dt>${escapeHtml(field.label)}</dt>`}
              <dd>${formatStructuredFieldValue(field.value, field.label)}</dd>
            </div>
          `).join("")}
        </dl>
      </section>
    `).join("")}</div>`;
  }

  function parseStructuredCompanyIntro(text) {
    return structuredCompanyIntroFormatter.parseStructuredCompanyIntro(text);
  }

  function displayCompanyIntroHeading(heading) {
    return String(heading || "").replace(/^\d{1,2}\.\s*/, "").trim();
  }

  function appendStructuredIntroText(block, text) {
    return structuredCompanyIntroFormatter.appendStructuredIntroText(block, text);
  }

  function formatStructuredFieldValue(value, label = "") {
    if (isWebsiteLinkField(label)) return formatLinkFieldValue(value);
    if (isMarkdownTableBlock(value)) return formatRichText(value);
    if (/(?:^|[。；;]\s*|\s)\d{1,2}[.)、．]\s*[\u4e00-\u9fa5A-Za-z]/.test(String(value || ""))) {
      return formatRichText(value, {
        preserveLineBreaks: true,
        preferBulletList: true
      });
    }
    return formatInlineMarkdown(value);
  }

  function splitStructuredIntroFields(text) {
    return structuredCompanyIntroFormatter.splitStructuredIntroFields(text);
  }

  global.WikiFormatters = {
    formatCitations, excerpt,
    formatIntroParagraphs,
    formatStructuredCompanyIntro,
    parseStructuredCompanyIntro,
    appendStructuredIntroText,
    splitStructuredIntroFields,
    formatRichText, formatMarkdownDocument,
    formatFinancialDataText,
    parseFinancialDataStructure,
    formatFinancialDataStructure,
    formatFinancingDataStructure,
    formatFinancingHistoryText,
    normalizeDisplayText,
    splitDisplayBlock,
    formatEditorText,
    normalizeEditorLine,
    buildEditorParagraphs,
    isShortEditorHeading,
    restoreMarkdownBreaks,
    decodeHtmlEntitiesDeep,
    decodeHtmlEntities,
    stripNoiseTokens,
    formatMarkdownBlock,
    isMarkdownTableBlock,
    isMarkdownTableLine,
    isCompactMarkdownTableBlock,
    formatMarkdownTable,
    formatCompactMarkdownTable,
    parseTableCells,
    extractFinancialRows,
    sortRowsByPeriod,
    periodSortKey,
    removeFinancialRowsText,
    extractFinancingRows,
    parseFinancingRow,
    removeFinancingRowsText,
    tableCell,
    formatInlineMarkdown,
    formatMarkdownImage,
    formatLinkFieldValue,
    normalizeHttpUrl,
    isWebsiteLinkField,
    splitIntroParagraphs,
    escapeHtml
  };
})(window);
