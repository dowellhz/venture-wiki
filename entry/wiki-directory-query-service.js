const {
  getCompanyInvestmentCategoryPairs,
  getCompanyInvestmentFieldText,
  normalizeCompanyTaxonomy
} = require("../shared/company-investment-category-matcher.js");
const {
  parseTimestampMs,
  resolveEntryIngestedAt
} = require("../shared/date-utils.js");
const {
  CONTENT_TYPES: INDUSTRY_CONTENT_TYPES,
  normalizeIndustryEntryContentType,
  resolveIndustryEntryContentType
} = require("../shared/industry-entry-content-type.js");
const { getLatestFinancingRound } = require("../shared-company/company-intro-financing.js");
const { cleanBasicInfoFieldValue } = require("../shared-company/company-intro-basic-info.js");

function createWikiDirectoryQueryService({ investmentFieldTaxonomy = [] } = {}) {
  function buildSummary(state = {}) {
    const entries = safeEntries(state);
    const counts = {};
    for (const entry of entries) {
      const type = String(entry?.type || "").trim();
      if (!type) continue;
      counts[type] = (counts[type] || 0) + 1;
    }
    return {
      counts,
      companyTaxonomy: buildCompanyTaxonomySummary(state, entries),
      personTaxonomy: buildPersonTaxonomySummary(state, entries)
    };
  }

  function queryEntries(state = {}, options = {}) {
    const type = String(options.type || "公司").trim() || "公司";
    const pageSize = clampInt(options.pageSize, type === "人物" ? 15 : 10, 1, 100);
    const requestedPage = clampInt(options.page, 1, 1, 100000);
    const level1 = String(options.level1 || "").trim();
    const level2 = String(options.level2 || "").trim();
    const stageFilters = normalizeFilterValues(options.stageFilters || options.stages);
    const categoryFilters = normalizeFilterValues(options.categoryFilters || options.categories);
    const contentType = type === "行业" ? normalizeIndustryEntryContentType(options.contentType) : "";
    const hasGraphFilter = Boolean(String(options.graphKey || options.graphLabel || "").trim());
    const routed = safeEntries(state)
      .filter((entry) => entry?.type === type)
      .filter((entry) => matchesDirectoryFilters(entry, state, { type, level1, level2, hasGraphFilter }));
    const contentTypeCounts = type === "行业" ? buildIndustryContentTypeCounts(routed) : null;
    const filterOptions = type === "公司" ? buildCompanyFilterOptions(routed, state) : null;
    const all = routed
      .filter((entry) => !contentType || resolveIndustryEntryContentType(entry) === contentType)
      .filter((entry) => matchesCompanyListFilters(entry, state, { type, stageFilters, categoryFilters }))
      .sort(compareEntriesByStableIngestTime);
    const total = all.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = Math.min(requestedPage, totalPages);
    const entries = all
      .slice((currentPage - 1) * pageSize, currentPage * pageSize)
      .map((entry) => summarizeDirectoryEntry(entry, state));
    return {
      type,
      route: {
        level1,
        level2,
        stageFilters,
        categoryFilters,
        page: currentPage,
        pageSize,
        graphNodeType: String(options.graphNodeType || ""),
        graphKey: String(options.graphKey || ""),
        graphLabel: String(options.graphLabel || ""),
        contentType
      },
      total,
      totalPages,
      currentPage,
      ...(contentTypeCounts ? { contentTypeCounts } : {}),
      ...(filterOptions ? { filterOptions } : {}),
      entries
    };
  }

  function buildIndustryContentTypeCounts(entries = []) {
    const counts = Object.fromEntries(INDUSTRY_CONTENT_TYPES.map((item) => [item.key, 0]));
    entries.forEach((entry) => {
      const key = resolveIndustryEntryContentType(entry);
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }

  function matchesCompanyListFilters(entry, state, { type, stageFilters, categoryFilters }) {
    if (type !== "公司") return true;
    const stage = getCompanyStage(entry) || "未明确";
    if (stageFilters.length && !stageFilters.includes(stage)) return false;
    if (categoryFilters.length) {
      const matched = getCompanyCategories(entry, state).some((item) => categoryFilters.includes(item.level1));
      if (!matched) return false;
    }
    return true;
  }

  function buildCompanyFilterOptions(entries = [], state = {}) {
    const stages = Array.from(new Set(entries.map((entry) => getCompanyStage(entry) || "未明确"))).sort(compareCompanyStages);
    const presentCategories = new Set(entries.flatMap((entry) => getCompanyCategories(entry, state).map((item) => item.level1)));
    const taxonomyOrder = getCompanyTaxonomy(state).map((item) => item.level1);
    const categories = Array.from(presentCategories).sort((a, b) => {
      const ai = taxonomyOrder.indexOf(a);
      const bi = taxonomyOrder.indexOf(b);
      if (ai >= 0 || bi >= 0) return (ai >= 0 ? ai : taxonomyOrder.length) - (bi >= 0 ? bi : taxonomyOrder.length);
      return String(a).localeCompare(String(b), "zh-Hans-CN");
    });
    return { stages, categories };
  }

  function matchesDirectoryFilters(entry, state, { type, level1, level2, hasGraphFilter }) {
    if (type === "公司" && (level1 || level2)) {
      return getCompanyCategories(entry, state).some((item) => {
        if (level1 && item.level1 !== level1) return false;
        if (level2 && item.level2 !== level2) return false;
        return true;
      });
    }
    if (type === "人物" && (level1 || level2)) {
      return getPersonCategories(entry).some((item) => {
        if (level1 && item.level1 !== level1) return false;
        if (level2 && item.level2 !== level2) return false;
        return true;
      });
    }
    if (type === "行业" && hasGraphFilter) return false;
    return true;
  }

  function summarizeDirectoryEntry(entry = {}, state = {}) {
    const type = entry.type || "";
    const categories = type === "公司" ? getCompanyCategories(entry, state) : type === "人物" ? getPersonCategories(entry) : [];
    return {
      id: entry.id || "",
      title: entry.title || "",
      type,
      status: entry.status || "",
      summary: entry.summary || "",
      aliases: normalizeAliases(entry.companyAliases),
      categoryText: categories.map((item) => [item.level1, item.level2].filter(Boolean).join(" / ")).filter(Boolean).join("；"),
      investmentFieldText: type === "公司" ? getCompanyInvestmentFieldText(entry) : "",
      stage: type === "公司" ? getCompanyStage(entry) : "",
      renderMode: entry.renderMode || "",
      researchTemplate: entry.researchTemplate || "",
      contentType: type === "行业" ? resolveIndustryEntryContentType(entry) : "",
      currentTitle: entry.personProfile?.currentTitle || "",
      currentCompanies: Array.isArray(entry.personProfile?.currentCompanies) ? entry.personProfile.currentCompanies : [],
      updatedAt: entry.updatedAt || "",
      ingestedAt: entry.ingestedAt || "",
      createdAt: entry.createdAt || ""
    };
  }

  function buildCompanyTaxonomySummary(state = {}, entries = safeEntries(state)) {
    const taxonomy = getCompanyTaxonomy(state);
    const configured = taxonomy.length ? taxonomy : inferCompanyTaxonomy(entries, state);
    const companyEntries = entries.filter((entry) => entry?.type === "公司");
    const categoryCache = new Map();
    const categoriesFor = (entry) => {
      if (!categoryCache.has(entry)) categoryCache.set(entry, getCompanyCategories(entry, state));
      return categoryCache.get(entry);
    };
    return configured.map((category) => {
      const level2Rows = (category.level2 || []).map((name) => ({
        name,
        count: companyEntries.filter((entry) => categoriesFor(entry).some((item) => item.level1 === category.level1 && item.level2 === name)).length
      }));
      return {
        level1: category.level1,
        count: companyEntries.filter((entry) => categoriesFor(entry).some((item) => item.level1 === category.level1)).length,
        level2: level2Rows
      };
    });
  }

  function buildPersonTaxonomySummary(_state = {}, entries = []) {
    const map = new Map();
    entries.filter((entry) => entry?.type === "人物").forEach((entry) => {
      getPersonCategories(entry).forEach(({ level1, level2 }) => {
        if (!level1) return;
        if (!map.has(level1)) map.set(level1, new Map());
        const level2Map = map.get(level1);
        level2Map.set(level2 || "未明确领域", (level2Map.get(level2 || "未明确领域") || 0) + 1);
      });
    });
    return Array.from(map.entries())
      .map(([level1, level2Map]) => ({
        level1,
        count: Array.from(level2Map.values()).reduce((sum, count) => sum + count, 0),
        level2: Array.from(level2Map.entries()).map(([name, count]) => ({ name, count }))
      }))
      .sort((a, b) => b.count - a.count || a.level1.localeCompare(b.level1, "zh-Hans-CN"));
  }

  function inferCompanyTaxonomy(entries = [], state = {}) {
    const map = new Map();
    entries.filter((entry) => entry?.type === "公司").forEach((entry) => {
      getCompanyCategories(entry, state).forEach(({ level1, level2 }) => {
        if (!level1) return;
        if (!map.has(level1)) map.set(level1, new Set());
        if (level2) map.get(level1).add(level2);
      });
    });
    return Array.from(map.entries()).map(([level1, level2]) => ({ level1, level2: Array.from(level2) }));
  }

  function getCompanyCategories(entry = {}, state = {}) {
    const precomputed = normalizePrecomputedCategories(entry.directoryCategories);
    if (precomputed.length) return uniqueCategoryPairs(precomputed);
    const taxonomy = getCompanyTaxonomy(state);
    const result = getCompanyInvestmentCategoryPairs(entry, taxonomy);
    if (result.length) return uniqueCategoryPairs(result);
    const fallback = String(entry.sections?.行业分类 || "").trim();
    if (fallback) return parseCategoryText(fallback);
    return [{ level1: "其他", level2: "未明确领域" }];
  }

  function getCompanyTaxonomy(state = {}) {
    const configured = normalizeTaxonomy(state.companyTaxonomy);
    return configured.length ? configured : normalizeTaxonomy(investmentFieldTaxonomy);
  }

  function normalizeTaxonomy(value) {
    return normalizeCompanyTaxonomy(value);
  }

  function normalizePrecomputedCategories(value = []) {
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => ({ level1: String(item?.level1 || "").trim(), level2: String(item?.level2 || "未明确领域").trim() }))
      .filter((item) => item.level1);
  }

  return {
    buildSummary,
    queryEntries,
    summarizeDirectoryEntry
  };
}

function getPersonCategories(entry = {}) {
  const categories = Array.isArray(entry.personProfile?.industryCategories)
    ? entry.personProfile.industryCategories
    : [];
  const result = categories
    .map((item) => ({ level1: String(item?.level1 || "").trim(), level2: String(item?.level2 || "").trim() }))
    .filter((item) => item.level1);
  if (result.length) return uniqueCategoryPairs(result);
  const sectionText = String(entry.sections?.行业分类 || "").trim();
  if (sectionText) return parseCategoryText(sectionText);
  return [{ level1: "其他", level2: "未明确领域" }];
}

function parseCategoryText(text = "") {
  const pairs = String(text || "")
    .split(/[;；、\n]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [level1, level2] = part.split(/\s*[/／>]\s*/);
      return { level1: String(level1 || "").trim(), level2: String(level2 || "未明确领域").trim() };
    })
    .filter((item) => item.level1);
  return pairs.length ? uniqueCategoryPairs(pairs) : [{ level1: "其他", level2: "未明确领域" }];
}

function uniqueCategoryPairs(items = []) {
  return Array.from(new Map(items.map((item) => [`${item.level1}/${item.level2}`, item])).values());
}

function getCompanyStage(entry = {}) {
  const basicInfo = entry.companyIntroData?.basicInfo || {};
  const direct = cleanBasicInfoFieldValue("公司阶段", basicInfo["公司阶段"] || basicInfo.fields?.["公司阶段"] || entry.sections?.公司阶段 || "");
  if (direct) return direct;
  const rounds = Array.isArray(entry.companyIntroData?.financing?.rounds) ? entry.companyIntroData.financing.rounds : [];
  const latest = getLatestFinancingRound(rounds);
  return cleanBasicInfoFieldValue("公司阶段", latest?.round || "");
}

function compareEntriesByStableIngestTime(a = {}, b = {}) {
  const left = stableIngestTimestamp(a);
  const right = stableIngestTimestamp(b);
  if (left !== right) return right - left;
  return String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN");
}

function stableIngestTimestamp(entry = {}) {
  return parseTimestampMs(resolveEntryIngestedAt(entry)) || parseTimestampMs(entry.updatedAt);
}

function normalizeAliases(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "")
    .split(/[、,，;；\n\r/｜|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function safeEntries(state = {}) {
  return Array.isArray(state.entries) ? state.entries : [];
}

function clampInt(value, fallback, min, max) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizeFilterValues(value) {
  const values = Array.isArray(value) ? value : (value === undefined || value === null || value === "" ? [] : [value]);
  return Array.from(new Set(values.flatMap((item) => String(item || "").split(",")).map((item) => item.trim()).filter(Boolean))).sort();
}

function compareCompanyStages(a, b) {
  const order = ["种子轮", "天使轮", "天使+轮", "Pre-A轮", "A轮", "A+轮", "B轮", "B+轮", "C轮", "C+轮", "D轮", "D+轮", "E轮", "E+轮", "F轮", "F+轮", "战略轮", "pre-IPO轮", "IPO轮", "上市申请阶段", "已上市", "未明确"];
  const ai = order.indexOf(a);
  const bi = order.indexOf(b);
  if (ai >= 0 || bi >= 0) return (ai >= 0 ? ai : order.length) - (bi >= 0 ? bi : order.length);
  return String(a).localeCompare(String(b), "zh-Hans-CN");
}

module.exports = { createWikiDirectoryQueryService };
