"use strict";

const {
  composeApplicationModules
} = require("../core/application-composition.js");
const {
  createIndustryDocumentModule
} = require("../industry-document/module.js");

function composeIndustryDocumentWorkerModules({
  capabilities = {},
  module = createIndustryDocumentModule()
} = {}) {
  return composeApplicationModules({
    capabilities,
    modules: [module]
  });
}

module.exports = { composeIndustryDocumentWorkerModules };
