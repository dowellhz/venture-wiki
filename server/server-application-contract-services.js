"use strict";

const { createQaContractAdapter } = require("./server-qa-contract-adapter.js");
const { createResearchContractAdapter } = require("./server-research-contract-adapter.js");
const {
  createContentGenerationContractAdapter
} = require("./server-content-generation-contract-adapter.js");
const { createEntryContractAdapter } = require("./server-entry-contract-adapter.js");
const { createPersonContractAdapter } = require("./server-person-contract-adapter.js");
const {
  createEntryPresentationContractAdapter
} = require("./server-entry-presentation-contract-adapter.js");
const {
  createRetrievalProjectionContractAdapters
} = require("./server-retrieval-projection-contract-adapter.js");
const { createAutomationContractAdapter } = require("./server-automation-contract-adapter.js");
const {
  createLegalWorkspaceContractAdapter
} = require("./server-legal-workspace-contract-adapter.js");
const { createReportingContractAdapter } = require("./server-reporting-contract-adapter.js");

function registerApplicationContractServices(container, {
  applicationModuleCatalog,
  relationEnabled = true
} = {}) {
  const adapterOptions = { applicationModuleCatalog };
  return container
    .registerValue("qaContractService", createQaContractAdapter(adapterOptions))
    .registerValue("researchContractService", createResearchContractAdapter({
      ...adapterOptions,
      searchRegion: "cn"
    }))
    .registerValue("overseasResearchContractService", createResearchContractAdapter({
      ...adapterOptions,
      searchRegion: "overseas"
    }))
    .registerValue(
      "contentGenerationContractService",
      createContentGenerationContractAdapter(adapterOptions)
    )
    .registerValue("entryContractService", createEntryContractAdapter(adapterOptions))
    .registerValue("personContractService", createPersonContractAdapter(adapterOptions))
    .registerValue(
      "entryPresentationContractService",
      createEntryPresentationContractAdapter(adapterOptions)
    )
    .registerValue(
      "retrievalProjectionContractServices",
      createRetrievalProjectionContractAdapters({ ...adapterOptions, relationEnabled })
    )
    .registerValue("automationContractService", createAutomationContractAdapter(adapterOptions))
    .registerValue(
      "legalWorkspaceContractService",
      createLegalWorkspaceContractAdapter(adapterOptions)
    )
    .registerValue("reportingContractService", createReportingContractAdapter(adapterOptions));
}

module.exports = { registerApplicationContractServices };
