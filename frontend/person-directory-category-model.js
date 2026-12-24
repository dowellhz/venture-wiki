(function initWikiPersonDirectoryCategoryModel(global) {
  function create({ companyDirectoryModel, companyNameNormalizer = resolveCompanyNameNormalizer(global) } = {}) {
    function getPersonInvestmentCategories(entry = {}, state = {}) {
      if (Array.isArray(entry.personProfile?.industryCategories) && entry.personProfile.industryCategories.length) {
        return entry.personProfile.industryCategories;
      }
      const relationCategories = getPersonRelationCompanyCategories(entry, state);
      if (relationCategories.length) return relationCategories;
      const text = [entry.sections?.行业分类, entry.summary, entry.personProfile?.profileText, entry.sections?.人物简介].filter(Boolean).join("\n");
      const taxonomy = companyDirectoryModel?.getCompanyTaxonomy?.(state) || companyDirectoryModel?.normalizeCompanyTaxonomy?.(state.companyTaxonomy || []) || [];
      const pairs = [];
      for (const category of taxonomy) {
        const level1Hit = text.includes(category.level1);
        for (const level2 of category.level2) {
          if (text.includes(level2) || level1Hit) pairs.push({ level1: category.level1, level2 });
        }
      }
      return pairs.length ? dedupeCategoryPairs(pairs) : [{ level1: "其他", level2: "未明确领域" }];
    }

    function getPersonRelationCompanyCategories(entry = {}, state = {}) {
      const entries = Array.isArray(state.entries) ? state.entries : [];
      const taxonomy = companyDirectoryModel?.getCompanyTaxonomy?.(state) || companyDirectoryModel?.normalizeCompanyTaxonomy?.(state.companyTaxonomy || []) || [];
      if (!taxonomy.length || !companyDirectoryModel?.getCompanyInvestmentCategories) return [];
      const companies = [];
      for (const relation of entry.personProfile?.companyRelations || []) {
        const company = findRelationCompany(entries, relation);
        if (company) companies.push(company);
      }
      if (!companies.length) {
        for (const name of entry.personProfile?.currentCompanies || []) {
          const company = findRelationCompany(entries, { companyName: name });
          if (company) companies.push(company);
        }
      }
      const pairs = [];
      for (const company of companies) {
        const categories = companyDirectoryModel.getCompanyInvestmentCategories(company, taxonomy) || [];
        for (const category of categories) {
          if (!isMeaningfulCategory(category)) continue;
          pairs.push(category);
        }
      }
      return dedupeCategoryPairs(pairs);
    }

    function findRelationCompany(entries = [], relation = {}) {
      const ids = [relation.companyEntryId, relation.companyId, relation.entryId].map((item) => String(item || "").trim()).filter(Boolean);
      if (ids.length) {
        const byId = entries.find((item) => item?.type === "公司" && ids.includes(String(item.id || "")));
        if (byId) return byId;
      }
      const names = [relation.companyName, ...(Array.isArray(relation.companyNames) ? relation.companyNames : [])]
        .map((item) => companyNameNormalizer.normalizeCompanyLookupName(item))
        .filter(Boolean);
      if (!names.length) return null;
      return entries.find((item) => item?.type === "公司" && names.includes(companyNameNormalizer.normalizeCompanyLookupName(item.title)));
    }

    return {
      getPersonInvestmentCategories,
      getPersonRelationCompanyCategories,
      isMeaningfulCategory
    };
  }

  function dedupeCategoryPairs(values = []) {
    return Array.from(new Map(values.map((item) => [`${item.level1}/${item.level2}`, item])).values());
  }

  function isMeaningfulCategory(category = {}) {
    const level1 = String(category.level1 || "").trim();
    const level2 = String(category.level2 || "").trim();
    if (!level1 || !level2) return false;
    if (level1 === "其他" && level2 === "未明确领域") return false;
    if (level2 === "未明确领域") return false;
    return true;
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
  global.WikiPersonDirectoryCategoryModel = api;
})(typeof window !== "undefined" ? window : globalThis);
