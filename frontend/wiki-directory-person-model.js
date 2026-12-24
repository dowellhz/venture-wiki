(function initWikiDirectoryPersonModel(_global) {
  function create({
    state = () => ({}),
    getCompanyTaxonomy = () => [],
    getFilteredPersonEntries = () => [],
    personDirectoryModel = null
  } = {}) {
    function getPersonLevel1Directory() {
      const currentState = state();
      return {
        taxonomy: personDirectoryModel?.getPersonLevel1Categories?.(currentState) || getCompanyTaxonomy().map((item) => ({ ...item, count: 0 })),
        personCount: getFilteredPersonEntries().length
      };
    }

    function getPersonLevel2Directory(level1) {
      const taxonomy = getPersonLevel1Directory().taxonomy || [];
      const category = taxonomy.find((item) => item.level1 === level1) || { level1, level2: ["未明确领域"], count: 0 };
      const entries = getFilteredPersonEntries({ level1 });
      return { category, entries, count: entries.length };
    }

    function getPersonEntryDirectory(level1, level2) {
      const entries = getFilteredPersonEntries({ level1, level2 });
      return { level1, level2, entries, count: entries.length };
    }

    function countPersonsInLevel2(level1, level2) {
      return personDirectoryModel?.countPersonsInLevel2?.(state(), level1, level2) || 0;
    }

    return {
      getPersonLevel1Directory,
      getPersonLevel2Directory,
      getPersonEntryDirectory,
      countPersonsInLevel2
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryPersonModel = api;
})(typeof window !== "undefined" ? window : globalThis);
