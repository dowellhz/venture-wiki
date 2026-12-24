"use strict";

function createEntryLookupContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("Entry lookup application module catalog is required");
  }
  const execute = async (name, message) => {
    const result = await applicationModuleCatalog.executeContract({
      kind: "query",
      name,
      version: 1,
      message
    });
    if (result?.ok === false) throw new Error(result.error || "Entry lookup unavailable");
    return result;
  };
  return Object.freeze({
    entries: Object.freeze({
      getById: (entryId) => execute("entry.lookup.get", { entryId }),
      findByNames: (names) => execute("entry.lookup.find-by-names", { names }),
      searchText: (query, options) => execute("entry.lookup.search", { query, options })
    })
  });
}

module.exports = { createEntryLookupContractAdapter };
