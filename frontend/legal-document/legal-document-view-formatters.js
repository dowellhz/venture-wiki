(function initWikiLegalDocumentViewFormatters(global) {
  function normalizeLegalMarkdown(value = "") {
    return String(value || "")
      .split(/\n{2,}/)
      .map((block) => normalizeMarkdownBlock(block))
      .join("\n\n")
      .trim();
  }

  function normalizeMarkdownBlock(block = "") {
    const text = String(block || "").trim();
    const inlineNumberedList = parseInlineNumberedList(text);
    if (!inlineNumberedList) return text;
    const intro = inlineNumberedList.intro ? `${inlineNumberedList.intro}\n` : "";
    return `${intro}${inlineNumberedList.items.map((item, index) => `${index + 1}. ${item}`).join("\n")}`;
  }

  function parseInlineNumberedList(block) {
    const text = String(block || "").trim();
    if (!/\s2[.)]\s/.test(text) || !/\b1[.)]\s/.test(text)) return null;
    const firstMarker = text.search(/\b1[.)]\s/);
    if (firstMarker < 0) return null;
    const intro = text.slice(0, firstMarker).trim();
    const numberedText = text.slice(firstMarker).trim();
    const parts = numberedText.split(/\s+(?=\d+[.)]\s)/).map((item) => item.trim()).filter(Boolean);
    if (parts.length < 2 || !parts.every((item) => /^\d+[.)]\s/.test(item))) return null;
    return {
      intro,
      items: parts.map((item) => item.replace(/^\d+[.)]\s*/, "").trim()).filter(Boolean)
    };
  }

  function formatJurisdiction(value) {
    return value === "us" ? "美国法律" : "中国法律";
  }

  function formatCitationTitle(citation = {}) {
    const title = citation.title || "法律文件";
    const section = [citation.sectionNumber, citation.sectionTitle].filter(Boolean).join(" ");
    return section ? `${title} · ${section}` : title;
  }

  const api = {
    normalizeLegalMarkdown,
    parseInlineNumberedList,
    formatJurisdiction,
    formatCitationTitle
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiLegalDocumentViewFormatters = api;
})(typeof window !== "undefined" ? window : globalThis);
