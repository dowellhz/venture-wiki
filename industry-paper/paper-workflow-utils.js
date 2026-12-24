"use strict";

const { Result } = require("../shared/result.js");
const { normalizeMetadata } = require("./paper-metadata-service.js");
const { arxivIdFromUrl, singleLine } = require("./paper-utils.js");

function buildInitialMetadataFromPayload(payload = {}) {
  return normalizeMetadata({
    title: payload.title,
    authors: payload.authors,
    institutions: payload.institutions,
    publicationYear: payload.publicationYear,
    doi: payload.doi,
    arxivId: payload.arxivId || arxivIdFromUrl(payload.url || ""),
    externalUrl: payload.url
  });
}

function buildRetrySourcePayload(source = null) {
  if (!source) return {};
  const url = singleLine(source.originalUrl || source.resolvedUrl);
  if (url) {
    return {
      sourceType: "url",
      url
    };
  }
  const pdfRef = singleLine(source.pdfRef);
  if (!pdfRef) return {};
  return {
    sourceType: "upload",
    stagedPath: pdfRef,
    filename: "paper.pdf"
  };
}

function preferParsedPdfTitle(metadata = {}, parsed = {}) {
  const parsedTitle = singleLine(parsed.metadata?.title);
  const currentTitle = singleLine(metadata.title);
  if (!parsedTitle || !currentTitle || parsedTitle === currentTitle) return metadata;
  if (isTitleVisibleInPaper(currentTitle, parsed)) return metadata;
  if (!isTitleVisibleInPaper(parsedTitle, parsed)) return metadata;
  return normalizeMetadata({
    ...metadata,
    title: parsedTitle,
    metadataSource: "PDF"
  });
}

function isTitleVisibleInPaper(title = "", parsed = {}) {
  const needle = compactTitle(title);
  if (!needle || needle.length < 12) return false;
  const haystack = compactTitle([
    parsed.metadata?.title || "",
    parsed.textPreview || "",
    parsed.pages?.[0]?.text || "",
    String(parsed.text || "").slice(0, 5000)
  ].join("\n"));
  return haystack.includes(needle);
}

function compactTitle(value = "") {
  return singleLine(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

function createNoopPaperStore() {
  const papers = new Map();
  const sources = new Map();
  return {
    async upsertPaper(paper) {
      papers.set(paper.id, { ...paper });
      return Result.ok({ paperId: paper.id });
    },
    async readPaperById(id) {
      return papers.get(id) || null;
    },
    async upsertPaperSource(source) {
      sources.set(source.id, { ...source });
      return Result.ok({ sourceId: source.id });
    },
    async listPaperSources(paperId) {
      return Array.from(sources.values()).filter((source) => source.paperId === paperId);
    },
    async findReusablePaperSourceByUrl(url) {
      const urls = new Set(Array.isArray(url) ? url : [url]);
      return Array.from(sources.values()).reverse().find((source) => (
        source.pdfRef && (urls.has(source.originalUrl) || urls.has(source.resolvedUrl))
      )) || null;
    }
  };
}

module.exports = {
  buildInitialMetadataFromPayload,
  buildRetrySourcePayload,
  preferParsedPdfTitle,
  createNoopPaperStore
};
