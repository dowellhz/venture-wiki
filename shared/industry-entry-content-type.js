(function initWikiIndustryEntryContentType(root) {
  const PAPER_ANALYSIS = "paper_analysis";
  const PROSPECTUS_ANALYSIS = "prospectus_analysis";
  const RESEARCH_REPORT = "research_report";
  const CONTENT_TYPES = Object.freeze([
    Object.freeze({ key: RESEARCH_REPORT, label: "研究报告", description: "行业概览、技术与商业研究" }),
    Object.freeze({ key: PAPER_ANALYSIS, label: "论文解读", description: "论文原文、方法与行业价值解读" }),
    Object.freeze({ key: PROSPECTUS_ANALYSIS, label: "招股书解读", description: "港股 IPO 基本面、反证与风险判断" })
  ]);

  function resolveIndustryEntryContentType(entry = {}) {
    const candidates = [
      entry.researchTemplate,
      entry.researchPlan?.template,
      entry.data?.contentType,
      entry.contentType
    ].map(normalizeIndustryEntryContentType);
    if (candidates.includes(PROSPECTUS_ANALYSIS)) return PROSPECTUS_ANALYSIS;
    return candidates.includes(PAPER_ANALYSIS) ? PAPER_ANALYSIS : RESEARCH_REPORT;
  }

  function normalizeIndustryEntryContentType(value) {
    const normalized = String(value || "").trim().toLowerCase();
    return [PAPER_ANALYSIS, PROSPECTUS_ANALYSIS, RESEARCH_REPORT].includes(normalized) ? normalized : "";
  }

  function getIndustryEntryContentTypeLabel(value) {
    const normalized = normalizeIndustryEntryContentType(value);
    return CONTENT_TYPES.find((item) => item.key === normalized)?.label || "";
  }

  const api = {
    PAPER_ANALYSIS,
    PROSPECTUS_ANALYSIS,
    RESEARCH_REPORT,
    CONTENT_TYPES,
    resolveIndustryEntryContentType,
    normalizeIndustryEntryContentType,
    getIndustryEntryContentTypeLabel
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.WikiIndustryEntryContentType = api;
})(typeof window !== "undefined" ? window : globalThis);
