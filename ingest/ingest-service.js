const { createIngestService } = require("./ingest-service-runtime.js");
const {
  buildModelMaterialInput,
  analyzeMaterialLocally,
  normalizeAnalysisResult,
  fillMissingSections,
  selectSectionsForAnalysis
} = require("./local-analyzer.js");
const { normalizeType, inferType, inferTitle, buildSections } = require("./entry-inference.js");
const { syncCompanyIntroSection } = require("../shared/analysis-postprocessor.js");
const {
  inferInvestmentField,
  getCompanyTaxonomyFromState,
  normalizeCompanyTaxonomy
} = require("../company/public.js");
const { shortenExtractionError } = require("./ingest-utils.js");

module.exports = {
  createIngestService,
  buildModelMaterialInput,
  analyzeMaterialLocally,
  normalizeAnalysisResult,
  normalizeType,
  fillMissingSections,
  selectSectionsForAnalysis,
  syncCompanyIntroSection,
  inferType,
  inferTitle,
  buildSections,
  inferInvestmentField,
  getCompanyTaxonomyFromState,
  normalizeCompanyTaxonomy,
  shortenExtractionError
};
