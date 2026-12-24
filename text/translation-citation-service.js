"use strict";

const {
  hasSameSourceCitations,
  normalizeSourceCitation,
  protectSourceCitations,
  restoreProtectedSourceCitations
} = require("./citation-utils.js");

function protectTranslationCitations(text = "", material = {}) {
  const inputText = String(text || "");
  const protectedInput = protectSourceCitations(inputText);
  const sources = collectMaterialSources(material);
  const inlineSources = collectInlineCitationSources(inputText);
  return {
    inputText,
    text: protectedInput.text,
    protectedCitations: protectedInput.citations,
    citationMappings: protectedInput.citations.map((item, index) => {
      const citation = String(item.citation || "");
      const ordinal = Number(citation.match(/\d+/)?.[0] || 0);
      const inlineSource = inlineSources.get(citation) || {};
      const ordinalSource = sources[ordinal - 1] || {};
      const source = {
        ...ordinalSource,
        ...inlineSource,
        id: inlineSource.id || inlineSource.sourceId || ordinalSource.id || ordinalSource.sourceId || "",
        sourceId: inlineSource.sourceId || inlineSource.id || ordinalSource.sourceId || ordinalSource.id || "",
        title: inlineSource.title || inlineSource.sourceTitle || ordinalSource.title || ordinalSource.sourceTitle || ordinalSource.name || "",
        url: inlineSource.url || inlineSource.sourceUrl || ordinalSource.url || ordinalSource.sourceUrl || ordinalSource.path || "",
        originalExcerpt: meaningfulInlineExcerpt(inlineSource.originalExcerpt)
          ? inlineSource.originalExcerpt
          : (ordinalSource.originalExcerpt || ordinalSource.text || ordinalSource.rawText || ordinalSource.excerpt || "")
      };
      return {
        index,
        citation,
        translatedCitation: citation,
        displayCitation: normalizeSourceCitation(citation) || citation,
        sourceId: String(source.id || source.sourceId || ""),
        sourceTitle: String(source.title || source.sourceTitle || source.name || ""),
        sourceUrl: String(source.url || source.sourceUrl || source.path || ""),
        originalExcerpt: String(source.originalExcerpt || ""),
        originalSource: {
          id: String(source.id || source.sourceId || ""),
          title: String(source.title || source.sourceTitle || source.name || ""),
          url: String(source.url || source.sourceUrl || source.path || "")
        }
      };
    })
  };
}

function meaningfulInlineExcerpt(value = "") {
  return String(value || "").replace(/\[[SR]\d+]/g, "").trim().length > 0;
}

function collectInlineCitationSources(text = "") {
  const blocks = String(text || "").split(/(?=^\[[SR]\d+]\s*)/gm);
  const sources = new Map();
  for (const block of blocks) {
    const citation = block.match(/^\[([SR]\d+)]/)?.[0] || "";
    if (!citation) continue;
    const firstLine = block.split("\n")[0] || "";
    const title = firstLine.replace(/^\[[SR]\d+]\s*/, "").trim();
    const url = block.match(/(?:URL|网址|来源链接)\s*[:：]\s*(https?:\/\/\S+)/i)?.[1]
      || block.match(/https?:\/\/[^\s)\]}]+/i)?.[0]
      || "";
    sources.set(citation, {
      title,
      url,
      originalExcerpt: block.trim().slice(0, 1200)
    });
  }
  return sources;
}

function restoreTranslationCitations(translatedText = "", protectedInput = {}) {
  const text = restoreProtectedSourceCitations(
    translatedText,
    protectedInput.protectedCitations
  );
  if (!hasSameSourceCitations(protectedInput.inputText, text)) {
    throw new Error("Translation changed source citations");
  }
  return {
    text,
    citationMappings: protectedInput.citationMappings || []
  };
}

function recordTranslationCitationMappings(context = {}, mappings = [], metadata = {}) {
  if (!context || typeof context !== "object" || !Array.isArray(mappings) || !mappings.length) return;
  if (!Array.isArray(context.translationCitationMappings)) {
    context.translationCitationMappings = [];
  }
  context.translationCitationMappings.push(...mappings.map((mapping) => ({
    ...mapping,
    ...metadata
  })));
}

function recordTextCitationMappings(context = {}, text = "", material = {}, metadata = {}) {
  const protectedInput = protectTranslationCitations(text, material);
  recordTranslationCitationMappings(context, protectedInput.citationMappings, metadata);
  return protectedInput.citationMappings;
}

function collectMaterialSources(material = {}) {
  const values = [
    material.sources,
    material.sourceMaterials,
    material.publicPages,
    material.pages
  ];
  const sources = [];
  const seen = new Set();
  for (const value of values) {
    for (const source of Array.isArray(value) ? value : []) {
      if (!source || typeof source !== "object") continue;
      const key = String(source.id || source.sourceId || source.url || source.sourceUrl || source.path || "");
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      sources.push(source);
    }
  }
  return sources;
}

module.exports = {
  collectMaterialSources,
  collectInlineCitationSources,
  protectTranslationCitations,
  recordTranslationCitationMappings,
  recordTextCitationMappings,
  restoreTranslationCitations
};
