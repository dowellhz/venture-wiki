(function initWikiIngestViewModelConfig(global) {
  const INDUSTRY_RESEARCH_TEMPLATES = {
    industry_overview: "行业概览", technical: "技术研究", commercial: "商业前景",
    investment: "投资价值", paper_analysis: "论文解读", prospectus_analysis: "招股书解读"
  };
  const INGEST_FORM_CONFIGS = {
    researchReportIngestForm: {
      kind: "research-report", entryType: "行业", nameSelector: "#researchReportNameInput",
      fileSelector: "", pasteSelector: "", submitSelector: "#researchReportSubmitBtn",
      messageSelector: "#researchReportMessage"
    },
    companyIngestForm: {
      kind: "company", entryType: "公司", nameSelector: "#companyNameIngestInput",
      fileSelector: "#companyFileInput", pasteSelector: "#companyPasteInput",
      submitSelector: "#companyIngestSubmitBtn", messageSelector: "#companyIngestMessage"
    },
    personIngestForm: {
      kind: "person", entryType: "人物", nameSelector: "#personNameIngestInput",
      fileSelector: "#personFileInput", pasteSelector: "#personPasteInput",
      submitSelector: "#personIngestSubmitBtn", messageSelector: "#personIngestMessage"
    }
  };
  const createSelectedDraftSetter = (setSelectedDraftId) => (value) => {
    if (typeof setSelectedDraftId === "function") setSelectedDraftId(value);
  };
  function selectedIndustryResearchTemplate(value) {
    const normalized = String(value || "industry_overview").trim();
    return Object.prototype.hasOwnProperty.call(INDUSTRY_RESEARCH_TEMPLATES, normalized) ? normalized : "industry_overview";
  }
  const industryResearchTemplateLabel = (value) => INDUSTRY_RESEARCH_TEMPLATES[selectedIndustryResearchTemplate(value)];
  function getIngestFormConfig(formId) {
    const key = Object.prototype.hasOwnProperty.call(INGEST_FORM_CONFIGS, formId) ? formId : "companyIngestForm";
    return { formId: key, ...INGEST_FORM_CONFIGS[key] };
  }
  const api = {
    INDUSTRY_RESEARCH_TEMPLATES, createSelectedDraftSetter, selectedIndustryResearchTemplate,
    industryResearchTemplateLabel, getIngestFormConfig
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiIngestViewModelConfig = api;
})(typeof window !== "undefined" ? window : globalThis);
