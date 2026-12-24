(function initWikiPersonDirectoryModel(global) {
  const seededEvidenceFactory = typeof require === "function" ? require("./person-directory-seeded-evidence.js") : global.WikiPersonDirectorySeededEvidence;
  const categoryModelFactory = typeof require === "function" ? require("./person-directory-category-model.js") : global.WikiPersonDirectoryCategoryModel;
  const seededPersonModelFactory = typeof require === "function" ? require("./person-directory-seeded-person-model.js") : global.WikiPersonDirectorySeededPersonModel;

  function create({ companyDirectoryModel, personFactModel = null, companyNameNormalizer = resolveCompanyNameNormalizer(global) }) {
    const facts = personFactModel || global.WikiPersonFactModel?.create?.({}) || null;
    const seededEvidence = seededEvidenceFactory?.create?.({ facts });
    const categoryModel = categoryModelFactory?.create?.({ companyDirectoryModel, companyNameNormalizer });
    const isMeaningfulCategory = (category) => Boolean(categoryModel?.isMeaningfulCategory?.(category));
    const seededPersonModel = seededPersonModelFactory?.create?.({
      companyDirectoryModel,
      seededEvidence,
      isMeaningfulCategory
    });

    function withSeededPersonEntries(state = {}) {
      return seededPersonModel?.withSeededPersonEntries?.(state) || state;
    }

    function buildSeededPersonEntries(state = {}) {
      return seededPersonModel?.buildSeededPersonEntries?.(state) || [];
    }

    function getPersonInvestmentCategories(entry = {}, state = {}) {
      return categoryModel?.getPersonInvestmentCategories?.(entry, state) || [{ level1: "其他", level2: "未明确领域" }];
    }

    function getPersonEntries({ state = {}, query = "", level1 = "", level2 = "" } = {}) {
      const normalizedQuery = String(query || "").trim().toLowerCase();
      const entries = (withSeededPersonEntries(state).entries || [])
        .filter((entry) => entry?.type === "人物")
          .filter((entry) => seededPersonModel?.isUsablePersonName?.(entry.title))
        .filter((entry) => {
          const categories = getPersonInvestmentCategories(entry, state);
          if (level1 && level2) return categories.some((item) => item.level1 === level1 && item.level2 === level2);
          if (level1) return categories.some((item) => item.level1 === level1);
          return true;
        })
        .filter((entry) => {
          if (!normalizedQuery) return true;
          const text = [
            entry.title,
            entry.summary,
            entry.personProfile?.profileText,
            Object.values(entry.sections || {}).join(" "),
            (entry.personProfile?.currentCompanies || []).join(" ")
          ].join(" ").toLowerCase();
          return text.includes(normalizedQuery);
        });
      return (seededPersonModel?.dedupePersonEntries?.(entries) || entries).map((entry) => withDisplayPersonCategories(entry, state)).sort(comparePersonEntries);
    }

    function withDisplayPersonCategories(entry = {}, state = {}) {
      const categories = getPersonInvestmentCategories(entry, state).filter(isMeaningfulCategory);
      if (!categories.length) return entry;
      return {
        ...entry,
        personProfile: {
          ...(entry.personProfile || {}),
          industryCategories: categories
        },
        sections: {
          ...(entry.sections || {}),
          行业分类: categories.map((item) => `${item.level1} / ${item.level2}`).join("；")
        }
      };
    }

    function getPersonLevel1Categories(state = {}) {
      const taxonomy = companyDirectoryModel?.getCompanyTaxonomy?.(state) || [];
      return taxonomy.map((category) => ({
        ...category,
        count: getPersonEntries({ state, level1: category.level1 }).length
      }));
    }

    function countPersonsInLevel2(state = {}, level1 = "", level2 = "") {
      return getPersonEntries({ state, level1, level2 }).length;
    }

    function comparePersonEntries(a, b) {
      const left = String(a?.updatedAt || "");
      const right = String(b?.updatedAt || "");
      if (left !== right) return right.localeCompare(left);
      return String(a?.title || "").localeCompare(String(b?.title || ""), "zh-Hans-CN");
    }

    return {
      withSeededPersonEntries,
      buildSeededPersonEntries,
      getPersonEntries,
      getPersonInvestmentCategories,
      getPersonLevel1Categories,
      countPersonsInLevel2,
      extractCeoNames: (...args) => seededPersonModel?.extractCeoNames?.(...args) || [],
      splitPersonNames: (...args) => seededPersonModel?.splitPersonNames?.(...args) || []
    };
  }

  function resolveCompanyNameNormalizer(globalRef) {
    if (globalRef?.CompanyNameNormalizer?.normalizeCompanyLookupName) return globalRef.CompanyNameNormalizer;
    if (typeof module !== "undefined" && module.exports && typeof require === "function") {
      return require("../shared/company-name-normalizer.js");
    }
    return {
      normalizeCompanyLookupName(value) {
        return String(value || "").trim().toLowerCase();
      }
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonDirectoryModel = api;
})(typeof window !== "undefined" ? window : globalThis);
