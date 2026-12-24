(function initWikiDirectoryCompanyModel(_global) {
  function create({
    ui = () => ({}),
    displayEntries = () => [],
    getCompanyTaxonomy = () => [],
    getFilteredCompanyEntries = () => [],
    countCompaniesInLevel1 = () => 0,
    getCompanyCount = () => null,
    hasDisplayableCompanyEntryContent = () => true
  } = {}) {
    function getCompanyLevel1Directory() {
      const currentUi = ui();
      const taxonomy = getCompanyTaxonomy();
      const companyEntries = displayEntries()
        .filter((entry) => entry?.type === "公司")
        .filter(hasDisplayableCompanyEntryContent);
      const backendCompanyCount = getCompanyCount();
      return {
        taxonomy,
        isListLayout: (currentUi.directoryLayout ?? currentUi.companyDirectoryLayout ?? "list") === "list",
        companyCount: backendCompanyCount !== null
          && backendCompanyCount !== undefined
          && backendCompanyCount !== ""
          && Number.isFinite(Number(backendCompanyCount))
          ? Number(backendCompanyCount)
          : companyEntries.length
      };
    }

    function getCompanyCardCategories() {
      return getCompanyTaxonomy().map((category) => ({
        ...category,
        count: countCompaniesInLevel1(category.level1)
      }));
    }

    function getCompanyCardPreviewEntries(limit = 5) {
      return getFilteredCompanyEntries().slice(0, limit);
    }

    function getCompanyLevel2Directory(level1) {
      const category = getCompanyTaxonomy().find((item) => item.level1 === level1) || { level1, level2: ["未明确领域"] };
      const entries = getFilteredCompanyEntries({ level1 });
      return { category, entries, count: entries.length };
    }

    function getCompanyEntryDirectory(level1, level2) {
      const entries = getFilteredCompanyEntries({ level1, level2 });
      return { level1, level2, entries, count: entries.length };
    }

    return {
      getCompanyLevel1Directory,
      getCompanyCardCategories,
      getCompanyCardPreviewEntries,
      getCompanyLevel2Directory,
      getCompanyEntryDirectory
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryCompanyModel = api;
})(typeof window !== "undefined" ? window : globalThis);
