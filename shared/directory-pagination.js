(function initWikiDirectoryPagination(_global) {
  const COMPANY_DIRECTORY_PAGE_SIZE = 15;
  const INDUSTRY_DIRECTORY_PAGE_SIZE = 15;
  const DEFAULT_TYPE_DIRECTORY_PAGE_SIZE = 10;

  function getDirectoryPageSize(type = "") {
    const normalizedType = String(type || "").trim();
    if (normalizedType === "公司" || normalizedType === "人物") return COMPANY_DIRECTORY_PAGE_SIZE;
    if (normalizedType === "行业") return INDUSTRY_DIRECTORY_PAGE_SIZE;
    return DEFAULT_TYPE_DIRECTORY_PAGE_SIZE;
  }

  const api = { COMPANY_DIRECTORY_PAGE_SIZE, INDUSTRY_DIRECTORY_PAGE_SIZE, getDirectoryPageSize };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryPagination = api;
})(typeof window !== "undefined" ? window : globalThis);
