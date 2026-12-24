"use strict";

const { createCompanyDirectoryUpdateService } = require("../entry/company-directory-update-service.js");
const { createEntryVersionApiService } = require("../entry/entry-version-api-service.js");

function createEntryVersionApiServiceWithDirectoryUpdates({
  modelAnalysisService,
  investmentFieldTaxonomy = [],
  postgresWikiStore,
  ...deps
} = {}) {
  const companyDirectoryUpdateService = createCompanyDirectoryUpdateService({
    classifyCompanyDirectory: modelAnalysisService?.classifyCompanyDirectory,
    readCompanyDirectoryTaxonomy: postgresWikiStore?.readCompanyDirectoryTaxonomy
      ? () => postgresWikiStore.readCompanyDirectoryTaxonomy()
      : async () => investmentFieldTaxonomy
  });
  return createEntryVersionApiService({
    ...deps,
    postgresWikiStore,
    companyDirectoryUpdateService
  });
}

module.exports = { createEntryVersionApiServiceWithDirectoryUpdates };
