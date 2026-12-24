const {
  COMPANY_INTRO_MODULES,
  BASIC_INFO_SECTION,
  BASIC_INFO_KIND,
  BASIC_INFO_FIELDS
} = require("./company-intro-schema-definition.js");
const {
  normalizeBasicInfoDataStructure,
  basicInfoDataToMarkdownText
} = require("./company-intro-basic-info.js");
const {
  renderFinancingRound,
  renderFinancingTable,
  renderFinancingSummary
} = require("./company-intro-financing.js");
const {
  extractFinancialRows,
  renderFinancialTable
} = require("./company-intro-progress.js");
const {
  parseCompanyIntroText
} = require("./company-intro-parser.js");
const {
  normalizeCompanyIntroData
} = require("./company-intro-normalizer.js");
const {
  buildCompanyIntroDataFromSections
} = require("./company-intro-section-builder.js");
const {
  mergeCompanyIntroData
} = require("./company-intro-merger.js");
const {
  renderCompanyIntroData
} = require("./company-intro-renderer.js");
const {
  validateCompanyIntroData
} = require("./company-intro-validator.js");

function buildBasicInfoSectionData(companyIntroData, options = {}) {
  const normalized = normalizeCompanyIntroData(companyIntroData || {}, options);
  return normalizeBasicInfoDataStructure(normalized.basicInfo, options);
}

module.exports = {
  COMPANY_INTRO_MODULES,
  BASIC_INFO_SECTION,
  BASIC_INFO_KIND,
  BASIC_INFO_FIELDS,
  normalizeCompanyIntroData,
  normalizeBasicInfoDataStructure,
  buildBasicInfoSectionData,
  basicInfoDataToMarkdownText,
  parseCompanyIntroText,
  renderCompanyIntroData,
  validateCompanyIntroData,
  buildCompanyIntroDataFromSections,
  mergeCompanyIntroData,
  renderFinancingRound,
  renderFinancingTable,
  renderFinancingSummary,
  renderFinancialTable,
  extractFinancialRows
};
