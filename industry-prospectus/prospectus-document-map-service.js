"use strict";

const { EVIDENCE_GROUPS } = require("./prospectus-evidence-selector.js");
const { LAYOUT_SENSITIVE_PATTERN } = require("./prospectus-page-quality-service.js");

function buildProspectusDocumentMap(pages = []) {
  const normalized = (Array.isArray(pages) ? pages : []).filter((page) => Number(page?.page) > 0);
  const sections = EVIDENCE_GROUPS.map((group) => {
    const pageNumbers = normalized
      .filter((page) => group.pattern.test(String(page.text || "")))
      .map((page) => Number(page.page));
    return pageNumbers.length ? {
      key: group.key,
      startPage: pageNumbers[0],
      endPage: pageNumbers[pageNumbers.length - 1],
      pageNumbers: pageNumbers.slice(0, 40),
      matchedPages: pageNumbers.length
    } : null;
  }).filter(Boolean);
  const tableCandidatePages = normalized.filter(isTableCandidatePage).map((page) => Number(page.page));
  return {
    pageCount: normalized.length,
    frontMatterPages: normalized.slice(0, 6).map((page) => Number(page.page)),
    sections,
    tableCandidatePages: tableCandidatePages.slice(0, 80),
    tableCandidateCount: tableCandidatePages.length
  };
}

function isTableCandidatePage(page = {}) {
  const text = String(page.text || "");
  const meaningful = text.replace(/\s+/g, "");
  if (!meaningful || !LAYOUT_SENSITIVE_PATTERN.test(text)) return false;
  const numericChars = (meaningful.match(/[0-9%.,]/g) || []).length;
  return numericChars / meaningful.length >= 0.06 || /\|[^\n]+\|/u.test(text);
}

module.exports = { buildProspectusDocumentMap, isTableCandidatePage };
