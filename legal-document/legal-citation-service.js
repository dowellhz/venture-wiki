"use strict";

function createLegalCitationService() {
  function buildCitationsFromHits(hits = [], { limit = 5 } = {}) {
    const retrievalChunkIds = new Set(hits.map((hit) => hit.id).filter(Boolean));
    let localIndex = 0;
    let webIndex = 0;
    const citations = hits.slice(0, limit).map((hit) => {
      if (hit.sourceType === "web") {
        const citation = normalizeCitationFromHit(hit, webIndex);
        webIndex += 1;
        return citation;
      }
      const citation = normalizeCitationFromHit(hit, localIndex);
      localIndex += 1;
      return citation;
    });
    return validateCitations(citations, hits, { retrievalChunkIds });
  }

  function normalizeCitationFromHit(hit = {}, index = 0) {
    const isWeb = hit.sourceType === "web";
    const locator = normalizeLocator(hit.locator, hit.fileId);
    return {
      id: `${isWeb ? "W" : "L"}${index + 1}`,
      sourceType: isWeb ? "web" : "file",
      fileId: isWeb ? "" : hit.fileId,
      chunkId: hit.id,
      url: hit.url || "",
      title: hit.title || hit.file?.name || hit.file?.filename || (isWeb ? "互联网补充来源" : "法律文件"),
      sectionPath: Array.isArray(hit.sectionPath) ? hit.sectionPath : [],
      sectionTitle: hit.sectionTitle || "",
      sectionNumber: hit.sectionNumber || "",
      quote: hit.quote || quoteFromText(hit.text || ""),
      locator: isWeb ? {} : locator,
      lineStart: isWeb ? 0 : locator.lineStart || 1,
      lineEnd: isWeb ? 0 : locator.lineEnd || locator.lineStart || 1
    };
  }

  function validateCitations(citations = [], hits = [], { retrievalChunkIds = new Set() } = {}) {
    const hitById = new Map(hits.map((hit) => [hit.id, hit]));
    return citations
      .filter((citation) => retrievalChunkIds.has(citation.chunkId))
      .filter((citation) => {
        const hit = hitById.get(citation.chunkId);
        return Boolean(hit) && quoteMatchesChunk(citation.quote, hit.text || hit.quote || "");
      })
      .map((citation) => citation.sourceType === "web"
        ? { ...citation, locator: {} }
        : { ...citation, locator: normalizeLocator(citation.locator, citation.fileId) });
  }

  function buildLocatorFromCitation(citation = {}) {
    if (citation?.sourceType === "web") return null;
    if (!citation?.fileId || !citation?.chunkId) return null;
    const locator = normalizeLocator(citation.locator, citation.fileId);
    return {
      fileId: citation.fileId,
      chunkId: citation.chunkId,
      quote: citation.quote || "",
      locator,
      lineStart: locator.lineStart || citation.lineStart || 1,
      lineEnd: locator.lineEnd || citation.lineEnd || locator.lineStart || 1
    };
  }

  return {
    buildCitationsFromHits,
    normalizeCitationFromHit,
    validateCitations,
    buildLocatorFromCitation
  };
}

function normalizeLocator(locator = {}, fileId = "") {
  const lineStart = Math.max(1, Number.parseInt(locator.lineStart || locator.line || 1, 10) || 1);
  const lineEnd = Math.max(lineStart, Number.parseInt(locator.lineEnd || lineStart, 10) || lineStart);
  return {
    type: locator.type || "line-range",
    fileId: locator.fileId || fileId,
    lineStart,
    lineEnd,
    highlightText: locator.highlightText || ""
  };
}

function quoteMatchesChunk(quote = "", chunkText = "") {
  const normalizedQuote = normalizeText(quote);
  const normalizedChunk = normalizeText(chunkText);
  if (!normalizedQuote || !normalizedChunk) return false;
  if (normalizedChunk.includes(normalizedQuote)) return true;
  const quoteChars = new Set(normalizedQuote);
  const overlap = Array.from(quoteChars).filter((char) => normalizedChunk.includes(char)).length;
  return overlap / Math.max(quoteChars.size, 1) >= 0.72;
}

function quoteFromText(text = "") {
  const compact = String(text || "").replace(/\s+/g, " ").trim();
  return compact.length > 220 ? `${compact.slice(0, 217)}...` : compact;
}

function normalizeText(value = "") {
  return String(value || "")
    .replace(/\s+/g, "")
    .replace(/[，。；、,.!?！？;:："'“”‘’（）()【】\[\]]/g, "")
    .toLowerCase();
}

module.exports = {
  createLegalCitationService,
  quoteMatchesChunk
};
