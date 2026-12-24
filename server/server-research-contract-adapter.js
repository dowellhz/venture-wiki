"use strict";

function createResearchContractAdapter({ applicationModuleCatalog, searchRegion = "cn" } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Research application module catalog is required");
  }
  const searchContractName = resolveSearchContractName(searchRegion);
  const execute = (kind, name, message, context) => applicationModuleCatalog.executeContract({
    kind,
    name,
    version: 1,
    message,
    ...(context === undefined ? {} : { context })
  });
  return Object.freeze({
    fetchConfiguredSearchInfo: (subject, queries, context) => execute(
      "query", searchContractName, { subject, queries, context }
    ),
    fetchCompanyInfoByQueries: (subject, queries, context) => execute(
      "query", searchContractName, { subject, queries, context, mode: "company" }
    ),
    fetchPublicPage: (url, options) => execute(
      "query", "research.page.fetch", { url, options }
    ),
    extractFile: (input = {}, context = {}) => {
      const { signal, onProgress, ...serializableInput } = input;
      return execute("command", "research.document.extract", { input: serializableInput }, {
        ...context,
        ...(signal ? { signal } : {}),
        ...(onProgress ? { onProgress } : {})
      });
    }
  });
}

function resolveSearchContractName(searchRegion) {
  if (searchRegion === "cn") return "research.search.cn";
  if (searchRegion === "overseas") return "research.search.overseas";
  throw new Error(`Unsupported research search region: ${searchRegion}`);
}

module.exports = { createResearchContractAdapter };
