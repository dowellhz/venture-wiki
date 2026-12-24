const {
  extractHeadingSection,
  extractUrlsFromText
} = require("./industry-research-report-utils.js");

function collectIndustryResearchSourceCandidates(result = {}) {
  const sources = [];
  const seen = new Set();
  const addSource = (source, candidateOrigin) => {
    const url = typeof source === "string"
      ? source
      : source?.url || source?.href || source?.link || "";
    const key = String(url || "").trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    sources.push(typeof source === "string"
      ? { title: source, url: source, candidateOrigin }
      : { ...source, candidateOrigin: source.candidateOrigin || candidateOrigin });
  };
  const formalReferences = extractHeadingSection(
    result.report || "",
    /^(?:参考来源|引用来源|资料来源)$/
  );
  for (const url of extractUrlsFromText(formalReferences)) addSource(url, "formal_reference");
  for (const source of Array.isArray(result.sources) ? result.sources : []) {
    addSource(source, "structured_research");
  }
  for (const url of extractUrlsFromText(result.report || "")) addSource(url, "final_report");
  return sources;
}

function verifiedIndustryResearchPages(pages = []) {
  return (Array.isArray(pages) ? pages : []).filter((page) => (
    page?.fetchStatus === "fetched"
      && Boolean(page?.contentHash)
      && Boolean(String(page.rawMarkdown || page.rawText || "").trim())
  ));
}

module.exports = {
  collectIndustryResearchSourceCandidates,
  verifiedIndustryResearchPages
};
