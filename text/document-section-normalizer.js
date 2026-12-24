"use strict";

function createDocumentSectionNormalizer({
  templates = {},
  normalizeWikiText,
  readSectionValue
} = {}) {
  function normalizeDocumentSections(type, sections) {
    const template = templates[type] || [];
    const orderedNames = [
      ...template,
      ...Object.keys(sections || {}).filter((name) => name !== "正文" && !template.includes(name))
    ];
    const normalized = Object.fromEntries(orderedNames.map((name) => {
      const value = normalizeDocumentMarkdown(readSectionValue(sections, name));
      return [name, value];
    }).filter(([, value]) => value));
    if (Object.keys(normalized).length) return normalized;
    const body = normalizeDocumentMarkdown(readSectionValue(sections, "正文"));
    return body ? { 正文: body } : {};
  }

  function normalizeDocumentMarkdown(value) {
    return normalizeWikiText(value, { keepParagraphs: true })
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  return {
    normalizeDocumentSections,
    normalizeDocumentMarkdown
  };
}

module.exports = {
  createDocumentSectionNormalizer
};
