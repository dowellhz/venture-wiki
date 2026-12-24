(function initWikiUsCompanyViewDirectoryModel(global) {
  const pagination = global.WikiDirectoryPagination || (typeof require !== "undefined" ? require("../../shared/directory-pagination.js") : {});
  const { COMPANY_DIRECTORY_PAGE_SIZE } = pagination;
function isGeneratedUsCompany(item = {}) {
  if (item.status === "archived_low_confidence") return false;
  return Boolean(item.publishedEntryId || item.publishedUsCompanyId || item.linkedEntryId);
}

function buildDirectoryMetrics(candidates = []) {
  return {
    published: candidates.filter((item) => item.status === "published_new" || item.publishedEntryId || item.publishedUsCompanyId).length,
    linked: candidates.filter((item) => item.status === "linked_existing" || item.linkedEntryId).length,
    ready: candidates.filter((item) => item.status === "auto_publish_ready").length,
    ingesting: candidates.filter((item) => ["queued", "running"].includes(String(item.ingestStatus || ""))).length,
    enriched: candidates.filter((item) => item.enrichmentStatus === "succeeded" && !item.publishedEntryId && !item.publishedUsCompanyId && !item.linkedEntryId).length
  };
}

function filterDirectoryCandidates(candidates = [], filter = "all") {
  const normalized = String(filter || "all");
  if (normalized === "published") return candidates.filter((item) => item.status === "published_new" || item.publishedEntryId || item.publishedUsCompanyId);
  if (normalized === "linked") return candidates.filter((item) => item.status === "linked_existing" || item.linkedEntryId);
  return candidates;
}

function paginateUsCompanies(items = [], options = {}) {
  const pageSize = Math.max(1, Number.parseInt(options.pageSize, 10) || COMPANY_DIRECTORY_PAGE_SIZE);
  const total = Array.isArray(items) ? items.length : 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(totalPages, Math.max(1, Number.parseInt(options.page, 10) || 1));
  const start = (currentPage - 1) * pageSize;
  return {
    total,
    totalPages,
    currentPage,
    pageSize,
    pageEntries: (Array.isArray(items) ? items : []).slice(start, start + pageSize)
  };
}

function buildPaginationPages(currentPage, totalPages) {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const pages = [1];
  const start = Math.max(2, currentPage - 1);
  const end = Math.min(totalPages - 1, currentPage + 1);
  if (start > 2) pages.push("...");
  for (let page = start; page <= end; page += 1) pages.push(page);
  if (end < totalPages - 1) pages.push("...");
  pages.push(totalPages);
  return pages;
}

function readUsCompanyOpenId(item = {}) {
  return String(item.publishedUsCompanyId || item.usCompanyId || item.publishedEntryId || item.linkedEntryId || "").trim();
}

function readUsCompanyFundingStage(item = {}) {
  return item.fundingRound ||
    item.companyIntroData?.funding?.latestRound ||
    item.companyIntroData?.financing?.latestRound ||
    item.formattedSections?.["本轮融资"]?.rounds?.[0]?.round ||
    item.formattedSections?.["融资历史"]?.rounds?.slice?.(-1)?.[0]?.round ||
    "未明确";
}

  const api = { buildDirectoryMetrics, buildPaginationPages, filterDirectoryCandidates, isGeneratedUsCompany, paginateUsCompanies, readUsCompanyFundingStage, readUsCompanyOpenId };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewDirectoryModel = api;
})(typeof window !== "undefined" ? window : globalThis);
