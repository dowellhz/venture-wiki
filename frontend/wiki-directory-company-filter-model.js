(function initWikiDirectoryCompanyFilterModel(_global) {
  const EMPTY_FILTER_SET = new Set();

  function create(deps = {}) {
    const {
      getUiState = () => ({}),
      setUiState = null,
      getCompanyTaxonomy = () => [],
      getCompanyCurrentStage = () => "",
      getCompanyEntryLevel1Categories = () => ["未明确领域"]
    } = deps;
    let listFilteredCompanyEntriesCache = null;
    let stageOptionsCache = [];

    function ui() {
      const value = typeof getUiState === "function" ? getUiState() : {};
      return value && typeof value === "object" ? value : {};
    }

    function invalidateListFilterCache() {
      listFilteredCompanyEntriesCache = null;
    }

    function getCompanyStageFilterOptions(items) {
      stageOptionsCache = Array.from(new Set((items || []).map(getCompanyCurrentStage).map((stage) => stage || "未明确")))
        .sort(compareCompanyStages);
      return stageOptionsCache;
    }

    function groupCompanyStageFilterOptions(stages = []) {
      stageOptionsCache = Array.from(new Set(stages)).sort(compareCompanyStages);
      return groupCompanyStages(stageOptionsCache);
    }

    function getCompanyCategoryFilterOptions(items) {
      const taxonomyOrder = getCompanyTaxonomy().map((item) => item.level1);
      const categories = new Set();
      for (const entry of items || []) {
        const entryCategories = getCompanyEntryLevel1Categories(entry);
        if (!entryCategories.length) categories.add("未明确领域");
        entryCategories.forEach((item) => categories.add(item || "未明确领域"));
      }
      return Array.from(categories).sort((a, b) => {
        const ai = taxonomyOrder.indexOf(a);
        const bi = taxonomyOrder.indexOf(b);
        if (ai >= 0 || bi >= 0) return (ai >= 0 ? ai : taxonomyOrder.length) - (bi >= 0 ? bi : taxonomyOrder.length);
        return String(a).localeCompare(String(b), "zh-Hans-CN");
      });
    }

    function getCompanyListFilterState() {
      const currentUi = ui();
      const stageFilters = currentUi.companyDirectoryStageFilters instanceof Set ? currentUi.companyDirectoryStageFilters : EMPTY_FILTER_SET;
      const categoryFilters = currentUi.companyDirectoryCategoryFilters instanceof Set ? currentUi.companyDirectoryCategoryFilters : EMPTY_FILTER_SET;
      return {
        stageFilters,
        categoryFilters,
        allStagesActive: stageFilters.size === 0,
        allCategoriesActive: categoryFilters.size === 0
      };
    }

    function hasActiveCompanyListFilters() {
      const filterState = getCompanyListFilterState();
      return !filterState.allStagesActive || !filterState.allCategoriesActive;
    }

    function setCompanyStageFilter(stage, checked) {
      const value = String(stage || "").trim();
      if (!value) return false;
      const currentUi = ui();
      const nextFilters = new Set(currentUi.companyDirectoryStageFilters instanceof Set ? currentUi.companyDirectoryStageFilters : []);
      if (value === "__all__") nextFilters.clear();
      else if (value.startsWith("__group__:")) {
        const groupKey = value.slice("__group__:".length);
        const group = groupCompanyStages(stageOptionsCache).find((item) => item.key === groupKey);
        for (const item of group?.stages || []) {
          if (checked) nextFilters.add(item);
          else nextFilters.delete(item);
        }
      }
      else if (checked) nextFilters.add(value);
      else nextFilters.delete(value);
      if (typeof setUiState === "function") {
        setUiState({
          ...currentUi,
          companyDirectoryStageFilters: nextFilters,
          directoryPage: 1,
          companyDirectoryPage: 1
        });
      }
      return true;
    }

    function setCompanyCategoryFilter(category, checked) {
      const value = String(category || "").trim();
      if (!value) return false;
      const currentUi = ui();
      const nextFilters = new Set(currentUi.companyDirectoryCategoryFilters instanceof Set ? currentUi.companyDirectoryCategoryFilters : []);
      if (value === "__all__") nextFilters.clear();
      else if (checked) nextFilters.add(value);
      else nextFilters.delete(value);
      if (typeof setUiState === "function") {
        setUiState({
          ...currentUi,
          companyDirectoryCategoryFilters: nextFilters,
          directoryPage: 1,
          companyDirectoryPage: 1
        });
      }
      return true;
    }

    function filterCompanyEntriesByListFilters(items) {
      const currentUi = ui();
      const stageFilters = currentUi.companyDirectoryStageFilters instanceof Set ? currentUi.companyDirectoryStageFilters : EMPTY_FILTER_SET;
      const categoryFilters = currentUi.companyDirectoryCategoryFilters instanceof Set ? currentUi.companyDirectoryCategoryFilters : EMPTY_FILTER_SET;
      const sourceItems = items || [];
      const cache = listFilteredCompanyEntriesCache;
      if (
        cache
        && cache.itemsRef === sourceItems
        && cache.itemsLength === sourceItems.length
        && cache.stageFiltersRef === stageFilters
        && cache.categoryFiltersRef === categoryFilters
      ) {
        return cache.result;
      }
      const result = sourceItems.filter((entry) => {
        const stageMatched = !stageFilters.size || stageFilters.has(getCompanyCurrentStage(entry) || "未明确");
        const categoryMatched = !categoryFilters.size || getCompanyEntryLevel1Categories(entry).some((category) => categoryFilters.has(category));
        return stageMatched && categoryMatched;
      });
      listFilteredCompanyEntriesCache = {
        itemsRef: sourceItems,
        itemsLength: sourceItems.length,
        stageFiltersRef: stageFilters,
        categoryFiltersRef: categoryFilters,
        result
      };
      return result;
    }

    return {
      invalidateListFilterCache,
      getCompanyStageFilterOptions,
      groupCompanyStageFilterOptions,
      getCompanyCategoryFilterOptions,
      getCompanyListFilterState,
      hasActiveCompanyListFilters,
      setCompanyStageFilter,
      setCompanyCategoryFilter,
      filterCompanyEntriesByListFilters
    };
  }

  function compareCompanyStages(a, b) {
    const ai = getCompanyStageSortKey(a);
    const bi = getCompanyStageSortKey(b);
    if (ai.rank !== bi.rank) return ai.rank - bi.rank;
    if (ai.variant !== bi.variant) return ai.variant - bi.variant;
    return String(a).localeCompare(String(b), "zh-Hans-CN");
  }

  function getCompanyStageSortKey(value) {
    const stage = String(value || "").trim().replace(/\s+/g, "");
    const lower = stage.toLowerCase();
    const plusCount = (stage.match(/\+/g) || []).length;
    if (!stage || /未明确|未知|不明确/.test(stage)) return { rank: 1000, variant: 0 };
    if (/孵化/.test(stage)) return { rank: 5, variant: plusCount };
    if (/初创/.test(stage)) return { rank: 7, variant: plusCount };
    if (/早期/.test(stage) && !/商业化/.test(stage)) return { rank: 8, variant: plusCount };
    if (/种子/.test(stage)) return { rank: 10, variant: plusCount };
    if (/^首轮(?:融资)?$/.test(stage)) return { rank: 15, variant: plusCount };
    if (/天使/.test(stage)) return { rank: 20, variant: plusCount };
    const preRound = lower.match(/^pre-?([a-f])(\+*)轮?$/);
    if (preRound) return { rank: 30 + letterRoundIndex(preRound[1]) * 20, variant: preRound[2].length };
    const letterRound = lower.match(/^([a-f])(\+*)轮?$/);
    if (letterRound) return { rank: 40 + letterRoundIndex(letterRound[1]) * 20, variant: letterRound[2].length };
    const numberedLetterRound = lower.match(/^([a-f])(\d+)(\+*)轮?$/);
    if (numberedLetterRound) return { rank: 40 + letterRoundIndex(numberedLetterRound[1]) * 20, variant: Number(numberedLetterRound[2]) || 1 };
    if (/成长/.test(stage)) return { rank: 145, variant: plusCount };
    if (/战略/.test(stage)) return { rank: 150, variant: /轮/.test(stage) ? plusCount : (/融资/.test(stage) ? 10 : 11) };
    if (/pre-?ipo|上市前/.test(lower)) return { rank: 160, variant: plusCount };
    if (/^ipo轮?$/.test(lower)) return { rank: 165, variant: plusCount };
    if (/上市申请|递表|ipo申报|ipo.*受理|上市.*受理/.test(lower)) return { rank: 170, variant: /受理/.test(stage) ? 1 : 0 };
    if (/已上市/.test(stage)) return { rank: 180, variant: plusCount };
    if (/研发|临床|量产|商业化/.test(stage)) return { rank: 200, variant: plusCount };
    if (/融资|投资/.test(stage)) return { rank: 220, variant: plusCount };
    if (/新一轮/.test(stage)) return { rank: 225, variant: plusCount };
    return { rank: 900, variant: plusCount };
  }

  function letterRoundIndex(letter) {
    return Math.max(0, "abcdef".indexOf(String(letter || "").toLowerCase()));
  }

  function groupCompanyStages(stages = []) {
    const groups = [
      { key: "early", label: "早期", stages: [] },
      { key: "growth", label: "成长期", stages: [] },
      { key: "late", label: "后期", stages: [] },
      { key: "other", label: "其他", stages: [] }
    ];
    const groupMap = new Map(groups.map((group) => [group.key, group]));
    for (const stage of Array.from(new Set(stages)).sort(compareCompanyStages)) {
      groupMap.get(getCompanyStageGroup(stage)).stages.push(stage);
    }
    return groups.filter((group) => group.stages.length);
  }

  function getCompanyStageGroup(stage) {
    const { rank } = getCompanyStageSortKey(stage);
    if (rank <= 40) return "early";
    if (rank >= 50 && rank <= 145) return "growth";
    if (rank >= 160 && rank <= 180) return "late";
    return "other";
  }

  const api = { create, compareCompanyStages, groupCompanyStages, getCompanyStageGroup };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryCompanyFilterModel = api;
})(typeof window !== "undefined" ? window : globalThis);
