(function initWikiAppCompanyIntroSync(global) {
  function syncCompanyIntroSection(type, sections, companyIntro) {
    const next = { ...(sections || {}) };
    if (type === "公司" && String(companyIntro || "").trim()) {
      next.公司简介 = summarizeCompanyIntroSection(companyIntro);
    }
    return next;
  }

  function summarizeCompanyIntroSection(text) {
    const value = String(text || "").replace(/\s*\n+\s*/g, " ").replace(/\s{2,}/g, " ").trim();
    if (value.length <= 300) return value;
    const citations = extractDisplaySourceCitations(value);
    const citationText = citations.length ? ` ${citations.slice(0, 3).join(" ")}` : "";
    const bodyText = stripDisplaySourceCitations(value).replace(/\s{2,}/g, " ").trim();
    const clipped = bodyText.slice(0, Math.max(80, 300 - citationText.length - 1));
    const sentenceEnd = Math.max(clipped.lastIndexOf("。"), clipped.lastIndexOf("；"), clipped.lastIndexOf("，"));
    const body = (sentenceEnd > 120 ? clipped.slice(0, sentenceEnd + 1) : clipped).trim();
    return `${body}${body.endsWith("。") ? "" : "。"}${citationText}`.trim();
  }

  function extractDisplaySourceCitations(text) {
    return Array.from(new Set((String(text || "").match(/\[[SR]\d+]/g) || []).map(normalizeDisplaySourceCitation)));
  }

  function normalizeDisplaySourceCitation(citation) {
    return String(citation || "").replace(/^\[R/, "[S");
  }

  function stripDisplaySourceCitations(text) {
    return String(text || "").replace(/\s*\[[SR]\d+]\s*/g, " ");
  }

  const api = {
    syncCompanyIntroSection,
    summarizeCompanyIntroSection,
    extractDisplaySourceCitations,
    normalizeDisplaySourceCitation,
    stripDisplaySourceCitations
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppCompanyIntroSync = api;
})(typeof window !== "undefined" ? window : globalThis);
