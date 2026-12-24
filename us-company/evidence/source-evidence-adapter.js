"use strict";

function normalizeUsCompanyEvidenceSources(sources = []) {
  return (Array.isArray(sources) ? sources : []).map((source) => {
    if (!source || typeof source !== "object") return source;
    const sourceText = joinText([
      source.parsedText,
      source.extractedMarkdown,
      source.summary,
      source.rawText,
      source.text,
      source.content,
      source.excerpt,
      source.sourceExcerpt,
      source.searchSummary
    ]);
    const publicPages = normalizePublicPages(source.publicPages);
    const pageText = publicPages
      .map((page) => joinText([page.title, page.rawText, page.rawMarkdown, page.searchSummary, page.text, page.content, page.excerpt, page.url]))
      .filter(Boolean)
      .join("\n\n");
    return {
      ...source,
      parsedText: joinText([sourceText, pageText]),
      publicPages
    };
  });
}

function normalizePublicPages(publicPages = []) {
  return (Array.isArray(publicPages) ? publicPages : []).map((page) => {
    if (!page || typeof page !== "object") return page;
    return {
      ...page,
      rawText: joinText([page.rawText, page.text, page.content, page.excerpt])
    };
  });
}

function joinText(parts = []) {
  return parts
    .map((part) => String(part || "").trim())
    .filter(Boolean)
    .join("\n\n");
}

module.exports = {
  normalizeUsCompanyEvidenceSources
};
