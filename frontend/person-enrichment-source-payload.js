(function initWikiPersonEnrichmentSourcePayload(global) {
  function buildPersonEnrichmentPayloadFromSource(source = {}) {
    const url = firstSourceUrl(source);
    const text = sourceTextForPersonEnrichment(source);
    if (!url && !text) return null;
    return {
      mode: url ? "manual_url" : "manual_text",
      url,
      text,
      title: source.title || url || "人物资料",
      sourceName: source.title || source.sourceName || "",
      sourceType: inferPersonSourceType(source),
      actor: "当前用户"
    };
  }

  function inferPersonSourceType(source = {}) {
    if (source.sourceType) return source.sourceType;
    if (source.channel === "人工添加 URL") return "media";
    return "";
  }

  function sourceTextForPersonEnrichment(source = {}) {
    return String(
      source.parsedText ||
      source.extractedMarkdown ||
      source.uploadedFile?.markdown ||
      source.uploadedFile?.text ||
      source.publicPages?.find?.((page) => String(page.rawText || "").trim())?.rawText ||
      ""
    ).trim();
  }

  function firstSourceUrl(source = {}) {
    return String(source.path || source.url || source.publicPages?.find?.((page) => page?.url)?.url || "").trim();
  }

  const api = {
    buildPersonEnrichmentPayloadFromSource
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonEnrichmentSourcePayload = api;
})(typeof window !== "undefined" ? window : globalThis);
