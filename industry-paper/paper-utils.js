"use strict";

const {
  normalizeDocumentText,
  singleLine,
  clipDocumentText,
  hashDocumentValue,
  nowIso
} = require("../shared/document-analysis-utils.js");

function normalizeText(value) {
  return normalizeDocumentText(value);
}

function clipText(value, max = 4000) {
  return clipDocumentText(value, max);
}

function hashText(value, prefix = "paper") {
  return hashDocumentValue(value, prefix);
}

function normalizeArray(value) {
  if (Array.isArray(value)) return value.map(singleLine).filter(Boolean);
  return String(value || "")
    .split(/[;；,\n]/u)
    .map(singleLine)
    .filter(Boolean);
}

function extractDoi(text) {
  const match = String(text || "").match(/\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i);
  return match ? match[0].replace(/[.,;:)\]}]+$/u, "") : "";
}

function extractArxivId(text) {
  const match = String(text || "").match(/\b(?:arXiv:)?(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+\/\d{7}(?:v\d+)?)\b/i);
  return match ? match[1] : "";
}

function normalizeArxivId(value) {
  return singleLine(extractArxivId(value) || value).replace(/v\d+$/i, "").toLowerCase();
}

function arxivIdFromDoi(value) {
  const match = singleLine(value).match(/^10\.48550\/arxiv\.([^/?#\s]+)$/i);
  return match ? normalizeArxivId(match[1]) : "";
}

function doiMatchesArxivId(doi, arxivId) {
  const doiArxivId = arxivIdFromDoi(doi);
  if (!doiArxivId) return true;
  const expected = normalizeArxivId(arxivId);
  return !expected || doiArxivId === expected;
}

function normalizeUrl(value) {
  const text = singleLine(value);
  if (!text) return "";
  try {
    return new URL(text).toString();
  } catch {
    return "";
  }
}

function arxivPdfUrl(value) {
  const id = arxivIdFromUrl(value);
  return id ? `https://arxiv.org/pdf/${id}.pdf` : "";
}

function arxivPdfDownloadUrls(value) {
  const id = arxivIdFromUrl(value);
  if (!id) return [];
  return [
    `https://export.arxiv.org/pdf/${id}`,
    `https://arxiv.org/pdf/${id}.pdf`,
    `https://arxiv.org/pdf/${id}`
  ];
}

function arxivIdFromUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return "";
  }
  if (!/(^|\.)arxiv\.org$/i.test(parsed.hostname)) return "";
  const match = parsed.pathname.match(/^\/(?:abs|html|pdf)\/([^/?#]+?)(?:\.pdf)?$/i);
  if (!match?.[1]) return "";
  return match[1];
}

function paperUrlVariants(value) {
  const normalized = normalizeUrl(value);
  if (!normalized) return [];
  const variants = new Set([normalized]);
  const arxivPdf = arxivPdfUrl(normalized);
  if (arxivPdf) {
    const id = arxivPdf.replace(/^https:\/\/arxiv\.org\/pdf\//i, "").replace(/\.pdf$/i, "");
    variants.add(arxivPdf);
    variants.add(`https://export.arxiv.org/pdf/${id}`);
    variants.add(`https://arxiv.org/pdf/${id}`);
    variants.add(`https://arxiv.org/html/${id}`);
    variants.add(`https://arxiv.org/abs/${id}`);
  }
  return Array.from(variants);
}

module.exports = {
  normalizeText,
  singleLine,
  clipText,
  hashText,
  nowIso,
  normalizeArray,
  extractDoi,
  extractArxivId,
  normalizeArxivId,
  arxivIdFromDoi,
  doiMatchesArxivId,
  normalizeUrl,
  arxivPdfUrl,
  arxivPdfDownloadUrls,
  arxivIdFromUrl,
  paperUrlVariants
};
