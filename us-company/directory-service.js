"use strict";

const { Result } = require("../shared/result.js");
const {
  normalizeStructuredCategory,
  readStructuredCategory
} = require("./directory-category-service.js");
const {
  resolveUsCompanyInvestmentField
} = require("./profile-core-sections.js");

function createUsCompanyDirectoryService({
  usCompanyStore = null,
  usCompanyDirectoryStateReader = null
} = {}) {
  async function listDirectory(options = {}) {
    if (isNativeUsCompanyStoreEnabled(usCompanyStore)
      && typeof usCompanyStore.readUsCompanyDirectoryPage === "function") {
      const result = await usCompanyStore.readUsCompanyDirectoryPage(options);
      return {
        ok: true,
        items: (result.records || []).map(companyToDirectoryItem).filter(Boolean),
        total: Number(result.total || 0) || 0,
        metrics: result.metrics || { total: 0, published: 0, linked: 0 },
        categoryFacets: Array.isArray(result.categoryFacets) ? result.categoryFacets : [],
        pagination: result.pagination || null
      };
    }
    const records = await readDirectoryRecords();
    if (!Array.isArray(records)) return Result.fail("US company store required");
    const items = records.map(companyToDirectoryItem).filter(Boolean);
    const filter = normalizeDirectoryFilter(options.filter);
    const query = normalizeSearch(options.q || options.query);
    const category = String(options.category || "").trim().slice(0, 80);
    const pageSize = normalizeLimit(options.pageSize || options.limit, 25, 100);
    const requestedPage = Math.max(1, Number.parseInt(options.page, 10) || 1);
    const categorized = category
      ? items.filter((item) => item.categoryText === category)
      : items;
    const filtered = applySearch(applyFilter(categorized, filter), query);
    const sorted = sortItems(filtered, options.sort);
    const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
    const page = Math.min(requestedPage, pageCount);
    const start = (page - 1) * pageSize;
    return {
      ok: true,
      items: sorted.slice(start, start + pageSize),
      total: sorted.length,
      metrics: buildMetrics(items),
      pagination: {
        page,
        pageSize,
        pageCount,
        hasPrev: page > 1,
        hasNext: page < pageCount
      }
    };
  }

  async function readDirectoryRecords() {
    if (isNativeUsCompanyStoreEnabled(usCompanyStore)) {
      if (typeof usCompanyStore.readUsCompanyDirectoryRecords === "function") {
        return usCompanyStore.readUsCompanyDirectoryRecords();
      }
      return usCompanyStore.readUsCompanyRecords();
    }
    if (usCompanyDirectoryStateReader?.readGeneratedUsCompanyEntries) {
      return usCompanyDirectoryStateReader.readGeneratedUsCompanyEntries();
    }
    return null;
  }

  return { listDirectory };
}

function isNativeUsCompanyStoreEnabled(store = null) {
  if (!store?.readUsCompanyRecords) return false;
  return typeof store.isEnabled === "function" ? Boolean(store.isEnabled()) : true;
}

function companyToDirectoryItem(company = {}) {
  if (!company?.id) return null;
  const isNativeUsCompany = company.usCompanyNative || company.usCompanyStorageVersion >= 2 || company.type === "US公司";
  const funding = readStructuredFunding(company);
  return {
    id: `entry:${company.id}`,
    nameEn: company.title || company.nameEn || company.companyName || "",
    companyName: company.title || company.companyName || "",
    status: "published_new",
    oneLinerZh: company.summary || company.description || company.oneLinerZh || company.descriptionZh || company.companyIntroData?.basicInfo?.summary || "",
    website: readStructuredWebsite(company),
    fundingRound: company.fundingRound || funding.round || "",
    fundingAmount: company.fundingAmount || funding.amount || "",
    investors: company.investors || funding.investors || "",
    categoryText: readStructuredCategory(company),
    investmentFieldText: readInvestmentFieldText(company),
    publishedEntryId: isNativeUsCompany ? "" : company.id,
    publishedUsCompanyId: company.id,
    publishedEntryTitle: company.title || "",
    updatedAt: company.updatedAt || company.updated_at || "",
    tags: Array.isArray(company.tags) ? company.tags : []
  };
}

function readInvestmentFieldText(company = {}) {
  return resolveUsCompanyInvestmentField(company);
}

function readStructuredWebsite(company = {}) {
  const basicInfo = company.companyIntroData?.basicInfo || {};
  const basic = company.companyIntroData?.basic || {};
  return company.website ||
    basicInfo.website ||
    basicInfo["官网 / 产品链接"] ||
    basicInfo["官网"] ||
    basicInfo["公司官网"] ||
    basic.website ||
    "";
}

function readStructuredFunding(company = {}) {
  const current = firstFundingRound(company.formattedSections?.["本轮融资"]);
  if (current.round || current.amount || current.investors) return current;
  const introFunding = fundingFromCompanyIntroData(company.companyIntroData);
  if (introFunding.round || introFunding.amount || introFunding.investors) return introFunding;
  const history = latestFundingRound(company.formattedSections?.["融资历史"]);
  if (history.round || history.amount || history.investors) return history;
  return {};
}

function fundingFromCompanyIntroData(companyIntroData = {}) {
  const financing = companyIntroData?.financing || companyIntroData?.funding || {};
  const latest = financing.latestRound && typeof financing.latestRound === "object"
    ? financing.latestRound
    : {};
  const latestFromRounds = latestFundingRound(financing);
  return {
    round: valueOrEmpty(latest.round || latest.name || financing.latestRound || financing.round || latestFromRounds.round),
    amount: valueOrEmpty(latest.amount || financing.latestAmount || financing.amount || latestFromRounds.amount),
    investors: investorsToText(latest.investors || financing.investors || latestFromRounds.investors)
  };
}

function firstFundingRound(data = {}) {
  const rows = Array.isArray(data?.rounds) ? data.rounds : [];
  return normalizeFundingRound(rows[0] || data?.latestRound || data);
}

function latestFundingRound(data = {}) {
  const rows = Array.isArray(data?.rounds) ? data.rounds : [];
  if (!rows.length) return normalizeFundingRound(data?.latestRound || data);
  return normalizeFundingRound(rows[rows.length - 1]);
}

function normalizeFundingRound(round = {}) {
  if (!round || typeof round !== "object") return {};
  return {
    round: valueOrEmpty(round.round || round.name || round.stage),
    amount: valueOrEmpty(round.amount || round.size),
    investors: investorsToText(round.investors || round.investorNames || round.investor)
  };
}

function valueOrEmpty(value) {
  return typeof value === "string" ? value.trim() : "";
}

function investorsToText(value) {
  if (Array.isArray(value)) return value.map(valueOrEmpty).filter(Boolean).join("；");
  return valueOrEmpty(value);
}

function buildMetrics(items = []) {
  return {
    total: items.length,
    published: items.filter((item) => item.publishedEntryId || item.publishedUsCompanyId).length,
    linked: items.filter((item) => item.linkedEntryId).length
  };
}

function applyFilter(items = [], filter = "all") {
  if (filter === "published") return items.filter((item) => item.publishedEntryId || item.publishedUsCompanyId);
  if (filter === "linked") return items.filter((item) => item.linkedEntryId);
  return items;
}

function applySearch(items = [], query = "") {
  if (!query) return items;
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return items;
  return items.filter((item) => {
    const text = [
      item.nameEn,
      item.companyName,
      item.oneLinerZh,
      item.website,
      item.fundingRound,
      item.fundingAmount,
      item.investors,
      item.investmentFieldText,
      item.publishedEntryTitle
    ].filter(Boolean).join(" ").toLowerCase();
    return tokens.every((token) => text.includes(token));
  });
}

function sortItems(items = [], sort = "") {
  const list = [...items];
  if (sort === "name_asc") return list.sort((a, b) => String(a.nameEn || "").localeCompare(String(b.nameEn || "")));
  if (sort === "name_desc") return list.sort((a, b) => String(b.nameEn || "").localeCompare(String(a.nameEn || "")));
  return list.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")) || String(a.nameEn || "").localeCompare(String(b.nameEn || "")));
}

function normalizeDirectoryFilter(value = "all") {
  const filter = String(value || "all").trim();
  return ["all", "published", "linked"].includes(filter) ? filter : "all";
}

function normalizeSearch(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
}

function normalizeLimit(value, fallback, max) {
  return Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));
}

module.exports = {
  applySearch,
  buildMetrics,
  companyToDirectoryItem,
  createUsCompanyDirectoryService,
  isNativeUsCompanyStoreEnabled,
  normalizeStructuredCategory,
  readInvestmentFieldText,
  readStructuredCategory,
  readStructuredFunding,
  readStructuredWebsite
};
