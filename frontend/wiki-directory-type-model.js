(function initWikiDirectoryTypeModel(global) {
  const paginationApi = typeof require === "function"
    ? require("../shared/directory-pagination.js")
    : global.WikiDirectoryPagination;
  const { getDirectoryPageSize } = paginationApi;
  const industryContentTypeApi = typeof require === "function"
    ? require("../shared/industry-entry-content-type.js")
    : global.WikiIndustryEntryContentType;
  const { CONTENT_TYPES: INDUSTRY_CONTENT_TYPES, resolveIndustryEntryContentType } = industryContentTypeApi;
  const CORE_TYPES = ["公司", "人物", "行业", "速递"];
  const HIDDEN_EMPTY_TYPES = new Set(["政策法规", "内部项目"]);
  const TYPE_ORDER = [...CORE_TYPES, "政策法规", "内部项目"];

  function create(deps = {}) {
    const {
      state = () => ({}),
      ui = () => ({}),
      displayEntries = () => [],
      getSearchQuery = () => "",
      templates = {},
      jobStatusApi = null,
      paginateEntries = defaultPaginateEntries,
      hasDisplayableCompanyEntryContent = () => true,
      compareEntriesByIngestTime = defaultCompareEntriesByTitle
    } = deps;

    function getHomeDirectoryItems() {
      const typeCounts = readTypeCounts();
      return [...new Set([...CORE_TYPES, ...Object.keys(templates)])]
        .map((type) => ({
          type,
          count: Object.prototype.hasOwnProperty.call(typeCounts, type)
            ? Number(typeCounts[type] || 0)
            : displayEntries().filter((entry) => entry?.type === type && (type !== "公司" || hasDisplayableCompanyEntryContent(entry))).length
        }))
        .filter((item) => item.count > 0 || !HIDDEN_EMPTY_TYPES.has(item.type))
        .sort(compareTypeOrder);
    }

    function readTypeCounts(current = state()) {
      const counts = current.counts?.byType || current.typeCounts || {};
      return counts && typeof counts === "object" ? counts : {};
    }

    function compareTypeOrder(left = {}, right = {}) {
      const leftIndex = TYPE_ORDER.indexOf(left.type);
      const rightIndex = TYPE_ORDER.indexOf(right.type);
      const normalizedLeft = leftIndex >= 0 ? leftIndex : TYPE_ORDER.length;
      const normalizedRight = rightIndex >= 0 ? rightIndex : TYPE_ORDER.length;
      if (normalizedLeft !== normalizedRight) return normalizedLeft - normalizedRight;
      return String(left.type || "").localeCompare(String(right.type || ""), "zh-Hans-CN");
    }

    function getTypeDirectoryRouteState(type = "") {
      const normalizedType = String(type || "").trim();
      const graphFilter = getResearchGraphFilter(type);
      return {
        type: normalizedType,
        page: ui().directoryPage ?? ui().companyDirectoryPage ?? 1,
        pageSize: getDirectoryPageSize(normalizedType),
        ...(normalizedType === "人物" ? {
          level1: ui().directoryLevel1 ?? ui().companyDirectoryLevel1 ?? "",
          level2: ui().directoryLevel2 ?? ui().companyDirectoryLevel2 ?? ""
        } : {}),
        graphNodeType: graphFilter?.nodeType || "",
        graphKey: graphFilter?.key || "",
        graphLabel: graphFilter?.label || "",
        contentType: normalizedType === "行业" ? String(ui().industryContentType || "") : ""
      };
    }

    function getTypeDirectory(type) {
      const query = String(getSearchQuery() || "").trim().toLowerCase();
      const allItems = displayEntries()
        .filter((entry) => entry?.type === type)
        .filter((entry) => {
          if (!query) return true;
          const text = [
            entry?.title,
            entry?.companyAliases,
            entry?.summary,
            type === "人物" ? entry?.personProfile?.profileText : entry?.companyIntro,
            Object.values(entry?.sections || {}).join(" ")
          ].filter(Boolean).join(" ").toLowerCase();
          return text.includes(query);
        })
        .sort(compareEntriesByIngestTime);
      const graphFilter = getResearchGraphFilter(type);
      const graphItems = graphFilter ? allItems.filter((entry) => matchesResearchGraphFilter(entry, type)) : allItems;
      const contentType = String(type || "") === "行业" ? String(ui().industryContentType || "") : "";
      const items = contentType ? graphItems.filter((entry) => resolveIndustryEntryContentType(entry) === contentType) : graphItems;
      return {
        type,
        entries: items,
        count: items.length,
        totalCount: allItems.length,
        graphFilter,
        contentType,
        contentCategories: String(type || "") === "行业" ? getIndustryContentCategories() : []
      };
    }

    function getIndustryContentCategories(pageCounts = null) {
      const allIndustryEntries = displayEntries().filter((entry) => entry?.type === "行业");
      const localCounts = allIndustryEntries.reduce((counts, entry) => {
        const key = resolveIndustryEntryContentType(entry);
        counts[key] = (counts[key] || 0) + 1;
        return counts;
      }, {});
      return INDUSTRY_CONTENT_TYPES.map((item) => ({
        ...item,
        count: Number(pageCounts?.[item.key] ?? localCounts[item.key] ?? 0)
      }));
    }

    function getResearchGraphFilter(type = "") {
      if (String(type || "") !== "行业") return null;
      return ui().researchGraphFilter || null;
    }

    function matchesResearchGraphFilter(entry, type) {
      const filter = getResearchGraphFilter(type);
      if (!filter) return true;
      return Array.isArray(filter.entryIds) && filter.entryIds.includes(entry?.id);
    }

    function getTypeActiveJobStatus(type) {
      return getTypeActiveJobStatuses(type)[0] || null;
    }

    function getTypeActiveJobStatuses(type) {
      const jobs = Array.isArray(ui().jobSummary?.activeJobs) ? ui().jobSummary.activeJobs : [];
      if (typeof jobStatusApi?.getTypeActiveJobStatuses === "function") {
        return jobStatusApi.getTypeActiveJobStatuses(type, jobs);
      }
      const status = jobStatusApi?.getTypeActiveJobStatus?.(type, jobs) || null;
      return status ? [status] : [];
    }

    function paginateTypeEntries(items, options = {}) {
      const pageSize = Number.isFinite(Number(options.pageSize)) ? Number(options.pageSize) : 10;
      const currentPage = ui().directoryPage ?? ui().companyDirectoryPage;
      const page = paginateEntries(items || [], currentPage, pageSize);
      return { ...page, pageSize };
    }

    return {
      getHomeDirectoryItems,
      getResearchGraphFilter,
      getTypeDirectoryRouteState,
      getTypeDirectory,
      getIndustryContentCategories,
      getTypeActiveJobStatus,
      getTypeActiveJobStatuses,
      paginateTypeEntries
    };
  }

  function defaultPaginateEntries(items = [], currentPage = 1, pageSize = 10) {
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, Number.parseInt(currentPage, 10) || 1), totalPages);
    return {
      total,
      totalPages,
      currentPage: page,
      pageEntries: items.slice((page - 1) * pageSize, page * pageSize)
    };
  }

  function defaultCompareEntriesByTitle(a, b) {
    return String(a?.title || "").localeCompare(String(b?.title || ""), "zh-Hans-CN");
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryTypeModel = api;
})(typeof window !== "undefined" ? window : globalThis);
