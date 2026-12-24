"use strict";

const { Result } = require("../shared/result.js");
const { isPaperTitleNoise } = require("./paper-title-quality.js");
const { clipText, doiMatchesArxivId, extractArxivId, extractDoi, normalizeText, singleLine } = require("./paper-utils.js");

function createPaperPdfParserService({
  documentExtractionService
} = {}) {
  async function parsePdf(input = {}) {
    if (!documentExtractionService?.extractFile) return Result.fail("PDF 解析服务不可用");
    const extraction = await documentExtractionService.extractFile({
      filename: input.filename || "paper.pdf",
      mime: "application/pdf",
      stagedPath: input.stagedPath,
      dataBase64: input.dataBase64 || (Buffer.isBuffer(input.buffer) ? input.buffer.toString("base64") : "")
    });
    if (!extraction?.ok) return Result.fail(extraction?.error || "PDF 无法解析正文");
    const text = normalizeText(extraction.markdown || extraction.text);
    if (text.length < 200) return Result.fail("PDF 正文过短，无法生成论文解读");
    const pages = splitPages(text);
    const firstPageText = pages[0]?.text || text.slice(0, 3000);
    const metadata = extractPaperMetadata(text, input);
    return Result.ok({
      text,
      textPreview: clipText(text, 2000),
      pages,
      pageCount: pages.length || null,
      engine: extraction.engine || "",
      metadata: {
        ...metadata,
        title: metadata.title || inferTitle(firstPageText, input.filename)
      }
    });
  }

  return { parsePdf, extractPaperMetadata, splitPages };
}

function splitPages(text) {
  const normalized = normalizeText(text);
  const markerMatches = Array.from(normalized.matchAll(/^## Page\s+(\d+)\s*$/gim));
  if (!markerMatches.length) {
    return chunkTextAsPages(normalized);
  }
  const pages = [];
  for (let index = 0; index < markerMatches.length; index += 1) {
    const current = markerMatches[index];
    const next = markerMatches[index + 1];
    const start = current.index + current[0].length;
    const end = next ? next.index : normalized.length;
    const pageNo = Number(current[1]);
    const pageText = normalized.slice(start, end).trim();
    if (pageText) pages.push({ page: pageNo, text: pageText, preview: clipText(pageText, 1000) });
  }
  return pages.length ? pages : chunkTextAsPages(normalized);
}

function chunkTextAsPages(text) {
  const chunks = [];
  const size = 4500;
  for (let offset = 0; offset < text.length; offset += size) {
    const pageText = text.slice(offset, offset + size).trim();
    if (pageText) chunks.push({ page: chunks.length + 1, text: pageText, preview: clipText(pageText, 1000), synthetic: true });
  }
  return chunks;
}

function extractPaperMetadata(text, input = {}) {
  const normalized = normalizeText(text);
  const arxivId = singleLine(input.arxivId || extractArxivId(`${input.originalUrl || ""}\n${normalized}`));
  return {
    title: singleLine(input.title || inferTitle(normalized, input.filename)),
    authors: normalizeAuthors(input.authors || inferAuthors(normalized)),
    institutions: normalizeAuthors(input.institutions || ""),
    publicationYear: input.publicationYear || inferYear(normalized, arxivId),
    abstract: input.abstract || inferAbstract(normalized),
    doi: normalizePaperDoi(input.doi || inferDoi(normalized, arxivId), arxivId),
    arxivId
  };
}

function inferTitle(text, filename = "") {
  const lines = normalizeText(text).split("\n").map(singleLine).filter(Boolean);
  const candidates = lines
    .filter((line) => line.length >= 8 && line.length <= 180)
    .filter((line) => !/^(abstract|introduction|references|keywords|doi:|arxiv:)/i.test(line))
    .filter((line) => !/^#+\s*page\s+\d+/i.test(line))
    .filter((line) => !isPaperTitleNoise(line));
  if (candidates.length) return combineTitleLines(candidates).replace(/^#+\s*/, "");
  return singleLine(filename).replace(/\.pdf$/i, "");
}

function combineTitleLines(candidates = []) {
  const first = String(candidates[0] || "");
  const second = String(candidates[1] || "");
  if (second && /[:：\-–—]$/u.test(first) && /^[A-Z0-9]/.test(second) && !/^(authors?|abstract|keywords?)\b/i.test(second)) {
    return `${first} ${second}`;
  }
  return first;
}

function metadataRegion(text) {
  const normalized = normalizeText(text);
  const referenceIndex = normalized.search(/\n\s*(?:references|bibliography)\s*\n/i);
  const end = referenceIndex > 0 ? Math.min(referenceIndex, 8000) : 8000;
  return normalized.slice(0, end);
}

function normalizePaperDoi(value, arxivId = "") {
  const doi = singleLine(value || "").replace(/^doi:\s*/i, "");
  if (!doi) return "";
  return doiMatchesArxivId(doi, arxivId) ? doi : "";
}

function inferDoi(text, arxivId = "") {
  const region = metadataRegion(text);
  const explicit = region.match(/\b(?:doi|digital object identifier)\s*[:：]?\s*(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)/i);
  if (explicit?.[1]) return normalizePaperDoi(explicit[1], arxivId);
  const candidate = extractDoi(region);
  if (arxivId && !/^10\.48550\/arxiv\./i.test(candidate)) return "";
  return normalizePaperDoi(candidate, arxivId);
}

function inferAuthors(text) {
  const lines = normalizeText(text).split("\n").map(singleLine).filter(Boolean).filter((line) => !isPaperTitleNoise(line)).slice(0, 20);
  const titleIndex = lines.findIndex((line) => line.length >= 8 && line.length <= 180);
  const afterTitle = titleIndex >= 0 ? lines.slice(titleIndex + 1, titleIndex + 5) : lines.slice(1, 5);
  const authorLine = afterTitle.find((line) => /[,;]| and |、/.test(line) && !/@|abstract|university|institute/i.test(line));
  return authorLine || "";
}

function normalizeAuthors(value) {
  if (Array.isArray(value)) return value.map(singleLine).filter(Boolean);
  return String(value || "")
    .split(/[,;；、]|\band\b/iu)
    .map((item) => singleLine(item).replace(/\d+$/u, ""))
    .filter((item) => item.length >= 2)
    .slice(0, 40);
}

function inferYear(text, arxivId = "") {
  const arxivYear = String(arxivId || "").match(/^(\d{2})\d{2}\./);
  if (arxivYear) return `20${arxivYear[1]}`;
  const match = normalizeText(text).slice(0, 5000).match(/\b(19\d{2}|20\d{2})\b/);
  return match ? match[1] : "";
}

function inferAbstract(text) {
  const normalized = normalizeText(text);
  const match = normalized.match(/(?:^|\n)\s*(?:#*\s*)?abstract\s*\n+([\s\S]{80,2500}?)(?=\n\s*(?:#*\s*)?(?:1\.?\s+)?introduction\b|\n\s*keywords\b|\n\s*index terms\b|\n\s*#|\n\s*[A-Z][A-Z\s]{4,}\n|$)/i);
  return match ? clipText(match[1], 1800) : "";
}

module.exports = {
  createPaperPdfParserService,
  extractPaperMetadata,
  splitPages
};
