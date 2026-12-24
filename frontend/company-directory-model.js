(function initWikiCompanyDirectoryModel(global) {
  function create({ parseTimestampMs, resolveEntryIngestedAt, formatDisplayTimestamp, formatCompanyAliases, investmentFieldTaxonomy }) {
    const investmentCategoryMatcher = global.WikiCompanyInvestmentCategoryMatcher || {};
    const PLACEHOLDER_RE = /当前来源未找到相关可确认信息|需补充材料|人工核验|待补充|待核验|暂无|不详|unknown|n\/a/i;
    const METADATA_ONLY_SECTIONS = new Set(["投资领域", "行业分类", "公司阶段"]);
    const { normalizeCompanyTaxonomy, getCompanyTaxonomy } = createCompanyTaxonomyModel({
      investmentCategoryMatcher,
      investmentFieldTaxonomy
    });

    function getCompanyInvestmentCategories(entry, taxonomy) {
      if (["pending", "missing", "stale"].includes(String(entry?.directoryCategoryStatus || ""))) return [];
      if (typeof investmentCategoryMatcher.getCompanyInvestmentCategoryPairs === "function") {
        const inferred = investmentCategoryMatcher.getCompanyInvestmentCategoryPairs(entry, taxonomy);
        if (inferred.length) return inferred;
      }
      const fieldText = String(entry?.sections?.投资领域 || "");
      const haystack = [fieldText, entry?.summary || "", entry?.companyIntro || "", entry?.title || ""].join("\n");
      const pairs = [];
      normalizeCompanyTaxonomy(taxonomy).forEach((category) => {
        const level1Hit = includesLoose(haystack, category.level1);
        category.level2.forEach((level2) => {
          if (includesLoose(haystack, level2) || (level1Hit && fieldText.includes("二级类目：未明确"))) {
            pairs.push({ level1: category.level1, level2 });
          }
        });
      });
      if (!pairs.length && entry?.directoryCategoryClassification?.method === "unclassified") {
        return [{ level1: "其他", level2: "未明确领域" }];
      }
      if (!pairs.length) return [];
      return Array.from(new Map(pairs.map((item) => [`${item.level1}/${item.level2}`, item])).values());
    }

    function includesLoose(text, needle) {
      const normalizedNeedle = normalizeInvestmentText(needle);
      return normalizedNeedle.length >= 2 && normalizeInvestmentText(text).includes(normalizedNeedle);
    }

    function normalizeInvestmentText(value) {
      return String(value || "").toLowerCase().replace(/[\s\-_/·・：:、，,]+/g, "");
    }

    function formatCompanyCategoryText(entry, taxonomy) {
      const investmentFieldText = String(entry?.investmentFieldText || "").trim();
      if (investmentFieldText) return investmentFieldText;
      const projectedCategoryText = String(entry?.categoryText || "").trim();
      if (projectedCategoryText) return projectedCategoryText;
      const status = String(entry?.directoryCategoryStatus || "");
      if (status === "pending") return "待分类（处理中）";
      if (status === "stale") return "分类待更新";
      if (status === "missing") return "待分类（缺失）";
      const categories = getCompanyInvestmentCategories(entry, taxonomy);
      if (!categories.length) return "待分类（缺失）";
      return categories.map((item) => item.level1 + " / " + item.level2).join("；");
    }

    function getCompanyEntryLevel1Categories(entry, taxonomy) {
      const categories = getCompanyInvestmentCategories(entry, taxonomy).map((item) => item.level1).filter(Boolean);
      return categories.length ? Array.from(new Set(categories)) : ["未明确领域"];
    }

    function companyEntryMatchesCategory(entry, level1, level2, taxonomy) {
      return getCompanyInvestmentCategories(entry, taxonomy).some((item) => item.level1 === level1 && item.level2 === level2);
    }

    function getFilteredCompanyEntries({ state = {}, query = "", level1 = "", level2 = "" } = {}) {
      const taxonomy = getCompanyTaxonomy(state);
      const normalizedQuery = String(query || "").trim().toLowerCase();
      return (state.entries || [])
        .filter((entry) => entry.type === "公司")
        .filter(hasDisplayableCompanyEntryContent)
        .filter((entry) => {
          if (level1 && level2) return companyEntryMatchesCategory(entry, level1, level2, taxonomy);
          if (level1) return getCompanyInvestmentCategories(entry, taxonomy).some((item) => item.level1 === level1);
          return true;
        })
        .filter((entry) => {
          if (!normalizedQuery) return true;
          const categories = getCompanyInvestmentCategories(entry, taxonomy).map((item) => item.level1 + " " + item.level2).join(" ");
          const text = [entry.title, formatCompanyAliases(entry), entry.summary, entry.companyIntro || "", categories, Object.values(entry.sections || {}).join(" ")].join(" ").toLowerCase();
          return text.includes(normalizedQuery);
        })
        .sort(compareEntriesByIngestTime);
    }

    function countCompaniesInLevel1(state, level1) {
      const taxonomy = getCompanyTaxonomy(state);
      const summary = taxonomy.find((item) => item.level1 === level1);
      if (summary && Object.prototype.hasOwnProperty.call(summary, "count")) return summary.count;
      return (state.entries || [])
        .filter((entry) => entry.type === "公司")
        .filter(hasDisplayableCompanyEntryContent)
        .filter((entry) => getCompanyInvestmentCategories(entry, taxonomy).some((item) => item.level1 === level1)).length;
    }

    function countCompaniesInLevel2(state, level1, level2) {
      const taxonomy = getCompanyTaxonomy(state);
      const summary = taxonomy.find((item) => item.level1 === level1);
      if (summary?.level2Counts && Object.prototype.hasOwnProperty.call(summary.level2Counts, level2)) {
        return summary.level2Counts[level2];
      }
      return (state.entries || [])
        .filter((entry) => entry.type === "公司")
        .filter(hasDisplayableCompanyEntryContent)
        .filter((entry) => companyEntryMatchesCategory(entry, level1, level2, taxonomy)).length;
    }

    function hasDisplayableCompanyEntryContent(entry) {
      if (String(entry?.type || "").trim() !== "公司") return true;
      if (hasUsefulCompanyText(entry.summary) || hasUsefulCompanyText(entry.companyIntro)) return true;
      return Object.entries(entry.sections || {}).some(([key, value]) => {
        const section = String(key || "").trim();
        return section && !METADATA_ONLY_SECTIONS.has(section) && hasUsefulCompanyText(value);
      });
    }

    function hasUsefulCompanyText(value) {
      const text = String(value || "").replace(/\s+/g, " ").trim();
      if (!text || PLACEHOLDER_RE.test(text)) return false;
      return /[\u4e00-\u9fa5A-Za-z0-9]{2,}/.test(text);
    }

    function compareEntriesByIngestTime(a, b) {
      const left = entryIngestTimestamp(a);
      const right = entryIngestTimestamp(b);
      if (left !== right) return right - left;
      return String(a?.title || "").localeCompare(String(b?.title || ""), "zh-Hans-CN");
    }

    function entryIngestTimestamp(entry) {
      return parseTimestampMs(resolveEntryIngestedAt(entry));
    }

    function formatEntryIngestTime(entry) {
      return formatDisplayTimestamp(resolveEntryIngestedAt(entry)) || formatDisplayTimestamp(entry?.updatedAt);
    }

    function getCompanyCurrentStage(entry) {
      const directStage = cleanCompanyStage(
        entry?.companyIntroData?.basicInfo?.["公司阶段"]
        || entry?.companyIntroData?.basicInfo?.fields?.["公司阶段"]
        || entry?.sections?.["公司阶段"]
      );
      if (directStage) return directStage;

      const structuredStage = getLatestStructuredFinancingStage(entry);
      if (structuredStage) return structuredStage;

      const text = [
        entry?.sections?.["本轮融资"],
        entry?.sections?.["融资历史"],
        entry?.summary,
        entry?.companyIntro
      ].filter(Boolean).join("\n");
      return inferCompanyCurrentStage(text);
    }

    function getLatestStructuredFinancingStage(entry) {
      const financingBlocks = [
        entry?.companyIntroData?.financing,
        entry?.formattedSections?.["融资历史"],
        entry?.formattedSections?.["本轮融资"]
      ];
      const rounds = financingBlocks
        .flatMap((block) => Array.isArray(block?.rounds) ? block.rounds : [])
        .map((item) => cleanCompanyStage(item?.round || item?.stage || item?.["轮次"]))
        .filter(Boolean);
      return rounds[rounds.length - 1] || "";
    }

    function cleanCompanyStage(value) {
      return String(value || "")
        .replace(/\[[A-Z]\d+(?:-[A-Z0-9]+)?(?:-P\d+)?\]/gi, "")
        .replace(/^公司阶段[:：]/, "")
        .trim();
    }

    function inferCompanyCurrentStage(text) {
      const value = cleanCompanyStage(text);
      if (!value) return "";
      const rounds = Array.from(value.matchAll(/((?:种子|天使|Pre-A|A|B|C|D|E|F|pre-IPO|IPO|战略)(?:\+)?轮)/gi))
        .map((match) => cleanCompanyStage(match[1]));
      if (rounds.length) return rounds[rounds.length - 1];
      if (/递表|上市申请|招股书|IPO申报|港交所|科创板/.test(value)) return "上市申请阶段";
      if (/已上市|上市公司|股票代码/.test(value)) return "已上市";
      return "";
    }

    function buildPaginationPages(currentPage, totalPages) {
      const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);
      const sorted = Array.from(pages).filter((page) => page >= 1 && page <= totalPages).sort((a, b) => a - b);
      const result = [];
      sorted.forEach((page) => {
        const last = result[result.length - 1];
        if (typeof last === "number" && page - last > 1) result.push("...");
        result.push(page);
      });
      return result;
    }

    function paginateEntries(entries = [], page = 1, pageSize = 10) {
      const total = entries.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const currentPage = Math.min(Math.max(1, Number.parseInt(page, 10) || 1), totalPages);
      return {
        total,
        totalPages,
        currentPage,
        pageEntries: entries.slice((currentPage - 1) * pageSize, currentPage * pageSize)
      };
    }

    return {
      normalizeCompanyTaxonomy,
      getCompanyTaxonomy,
      getCompanyInvestmentCategories,
      formatCompanyCategoryText,
      getCompanyEntryLevel1Categories,
      companyEntryMatchesCategory,
      getFilteredCompanyEntries,
      countCompaniesInLevel1,
      countCompaniesInLevel2,
      compareEntriesByIngestTime,
      entryIngestTimestamp,
      formatEntryIngestTime,
      getCompanyCurrentStage,
      getLatestStructuredFinancingStage,
      hasDisplayableCompanyEntryContent,
      cleanCompanyStage,
      inferCompanyCurrentStage,
      buildPaginationPages,
      paginateEntries
    };
  }

  function createCompanyTaxonomyModel({ investmentCategoryMatcher, investmentFieldTaxonomy }) {
    function normalizeCompanyTaxonomy(value) {
      if (typeof investmentCategoryMatcher.normalizeCompanyTaxonomy === "function") {
        return attachTaxonomySummary(investmentCategoryMatcher.normalizeCompanyTaxonomy(value), value);
      }
      if (!Array.isArray(value)) return [];
      return value
        .map((item) => ({
          level1: String(item?.level1 || "").trim(),
          level2: Array.isArray(item?.level2) ? item.level2.map(normalizeCompanyTaxonomyLevel2).filter(Boolean) : []
        }))
        .filter((item) => item.level1 && item.level2.length);
    }

    function attachTaxonomySummary(normalized = [], source = []) {
      const sourceByLevel1 = new Map((Array.isArray(source) ? source : [])
        .map((item) => [String(item?.level1 || "").trim(), item]));
      return normalized.map((category) => {
        const original = sourceByLevel1.get(category.level1) || {};
        const count = readSummaryCount(original.count);
        const level2Counts = Object.fromEntries((Array.isArray(original.level2) ? original.level2 : [])
          .map((item) => [normalizeCompanyTaxonomyLevel2(item), readSummaryCount(item?.count)])
          .filter(([name, itemCount]) => name && itemCount !== null));
        return {
          ...category,
          ...(count === null ? {} : { count }),
          ...(Object.keys(level2Counts).length ? { level2Counts } : {})
        };
      });
    }

    function getCompanyTaxonomy(state = {}) {
      const configured = normalizeCompanyTaxonomy(state.companyTaxonomy);
      return configured.length ? configured : normalizeCompanyTaxonomy(investmentFieldTaxonomy);
    }

    return { normalizeCompanyTaxonomy, getCompanyTaxonomy };
  }

  function readSummaryCount(value) {
    if (value === null || value === undefined || value === "") return null;
    const count = Number(value);
    return Number.isFinite(count) && count >= 0 ? count : null;
  }

  function normalizeCompanyTaxonomyLevel2(value) {
    if (value && typeof value === "object") {
      return String(value.name || value.level2 || value.label || value.value || "").trim();
    }
    return String(value || "").trim();
  }

  global.WikiCompanyDirectoryModel = { create };
})(window);
