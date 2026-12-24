"use strict";

const MIN_DOCUMENT_TEXT_CHARS = 120;
const MIN_EXPECTED_PAGE_TEXT_CHARS = 20;
const MIN_USEFUL_PAGE_TEXT_CHARS = 40;

function inspectPdfTextQuality(result = {}, options = {}) {
  const pages = normalizePages(result.pages, result.pageCount);
  const pageCount = pages.length || Number(result.pageCount || 0);
  const meaningfulByPage = pages.map((page) => meaningfulText(page.text));
  const totalTextChars = meaningfulByPage.reduce((sum, text) => sum + text.length, 0);
  const requiredTextChars = Math.max(
    Number(options.minDocumentTextChars || MIN_DOCUMENT_TEXT_CHARS),
    pageCount * Number(options.minExpectedPageTextChars || MIN_EXPECTED_PAGE_TEXT_CHARS)
  );
  const signatureCounts = countSignatures(meaningfulByPage);
  const repeatedSignatures = new Set(Array.from(signatureCounts.entries())
    .filter(([signature, count]) => signature.length <= 80 && count >= Math.max(3, Math.ceil(pageCount * 0.5)))
    .map(([signature]) => signature));
  const repeatedPageCount = meaningfulByPage.filter((text) => repeatedSignatures.has(text)).length;
  const readablePageCount = meaningfulByPage.filter((text) => (
    text.length >= Number(options.minUsefulPageTextChars || MIN_USEFUL_PAGE_TEXT_CHARS)
    && !repeatedSignatures.has(text)
  )).length;
  const insufficientText = totalTextChars < requiredTextChars;
  const dominatedByRepeatedText = pageCount >= 3 && repeatedPageCount >= Math.ceil(pageCount * 0.5);
  const requiresOcr = pageCount > 0 && (insufficientText || dominatedByRepeatedText);
  const targetPages = requiresOcr
    ? pages.filter((_page, index) => (
      meaningfulByPage[index].length < Number(options.minUsefulPageTextChars || MIN_USEFUL_PAGE_TEXT_CHARS)
      || repeatedSignatures.has(meaningfulByPage[index])
    )).map((page) => page.page)
    : [];
  return {
    ok: !requiresOcr,
    requiresOcr,
    reason: dominatedByRepeatedText
      ? "文本层主要由跨页重复短文本组成"
      : insufficientText
        ? "文本层有效内容不足"
        : "",
    pageCount,
    totalTextChars,
    requiredTextChars,
    readablePageCount,
    repeatedPageCount,
    targetPages
  };
}

function normalizePages(pages, reportedPageCount = 0) {
  const values = Array.isArray(pages) ? pages : [];
  const byPage = new Map(values.map((page, index) => [
    Number(page?.page || page?.pageNumber || index + 1),
    String(page?.text || "")
  ]));
  const pageCount = Math.max(Number(reportedPageCount || 0), ...byPage.keys(), 0);
  return Array.from({ length: pageCount }, (_, index) => ({
    page: index + 1,
    text: byPage.get(index + 1) || ""
  }));
}

function countSignatures(values) {
  const counts = new Map();
  for (const value of values) {
    if (!value) continue;
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return counts;
}

function meaningfulText(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
}

module.exports = {
  inspectPdfTextQuality,
  meaningfulText,
  normalizePages
};
