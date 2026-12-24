"use strict";

const {
  createCompanyCeoNameExtractionService
} = require("./company-ceo-name-extraction-service.js");
const {
  createCompanyDirectoryCategoryClassifierService
} = require("./company-directory-category-classifier-service.js");
const {
  createCompanyMaterialAnalysisService
} = require("./company-material-analysis-service.js");
const {
  createCompanySourceRelevanceService
} = require("./company-source-relevance-service.js");

function createCompanyModelAnalysisCapabilities(deps = {}) {
  const materialAnalysis = createCompanyMaterialAnalysisService(deps);
  const ceoNames = createCompanyCeoNameExtractionService(deps);
  const directoryCategory = createCompanyDirectoryCategoryClassifierService(deps);
  const sourceRelevance = createCompanySourceRelevanceService(deps);
  return Object.freeze({
    analyzeMaterial: materialAnalysis.analyzeMaterial,
    extractCompanyCeoNames: ceoNames.extractCompanyCeoNames,
    classifyCompanyDirectory: directoryCategory.classifyCompanyDirectory,
    classifyCompanySourcePages: sourceRelevance.classifyCompanySourcePages
  });
}

module.exports = {
  createCompanyModelAnalysisCapabilities
};
