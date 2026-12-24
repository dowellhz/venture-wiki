(function initUsCompanyTaxonomy(global) {
  const sharedConfig = typeof module === "object" && module.exports
    ? require("../shared/shared-config.js")
    : global.WikiConfig || {};
  const US_COMPANY_LEVEL1_CATEGORIES = (sharedConfig.investmentFieldTaxonomy || []).map((item) => ({
    level1: item.level1,
    level2: Array.isArray(item.level2) ? [...item.level2] : []
  }));

  const api = {
    US_COMPANY_LEVEL1_CATEGORIES,
    US_COMPANY_DIRECTORY_CATEGORIES: US_COMPANY_LEVEL1_CATEGORIES
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyTaxonomy = api;
})(typeof window !== "undefined" ? window : globalThis);
